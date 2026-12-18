import { supabase, isSupabaseConfigured } from './supabase';
import { generateId } from './utils';

let orgPromise: Promise<string> | null = null;

function isConnectivityError(msg: string): boolean {
  return (
    msg.includes('Failed to fetch') ||
    msg.includes('Load failed') ||
    msg.includes('NetworkError') ||
    msg.includes('UPSTREAM_UNREACHABLE') ||
    msg.includes('不可达') ||
    msg.includes('连接失败') ||
    msg.includes('超时')
  );
}

function formatOrgError(error: { message?: string; code?: string }): Error {
  const msg = error.message || String(error);
  if (msg.includes('security policy') || error.code === '42501') {
    return new Error(
      'Supabase 权限拒绝 (RLS受阻): 请前往 Supabase Dashboard 选择 Authentication -> Policies，关闭 organizations 表的 Row Level Security (RLS) 或添加允许匿名访问的策略。详情: ' + msg
    );
  }
  if (isConnectivityError(msg)) {
    return new Error(
      msg.includes('Supabase')
        ? msg
        : `无法连接到 Supabase 云服务（${msg}）。请检查 Supabase 项目是否已暂停、VITE_SUPABASE_URL 配置是否正确，或点击下方按钮使用本地离线模式。`
    );
  }
  return new Error(msg);
}

export async function getOrganizationId(): Promise<string> {
  if (!isSupabaseConfigured) return 'local-mock-org';
  
  if (orgPromise) return orgPromise;
  
  orgPromise = (async () => {
    try {
      const cachedOrgId = localStorage.getItem('current_org_id');
      if (cachedOrgId) {
        const { data, error } = await supabase.from('organizations').select('id').eq('id', cachedOrgId).limit(1);
        if (!error && data && data.length > 0) {
          return cachedOrgId;
        }
        if (error) {
          const msg = error.message || '';
          if (isConnectivityError(msg) || msg.includes('security policy') || error.code === '42501') {
            throw formatOrgError(error);
          }
        }
      }
      
      // If no valid cached org, try to get ANY organization
      const { data, error } = await supabase.from('organizations').select('id').limit(1);
      if (!error && data && data.length > 0) {
        localStorage.setItem('current_org_id', data[0].id);
        return data[0].id;
      }
      if (error) {
        throw formatOrgError(error);
      }
      
      const newOrgId = generateId();
      const { error: insertError } = await supabase.from('organizations').insert({ id: newOrgId, name: '默认组织' });
      
      if (insertError) {
        throw formatOrgError(insertError);
      }
      
      localStorage.setItem('current_org_id', newOrgId);
      return newOrgId;
    } catch (e: any) {
      orgPromise = null;
      console.error('Org init error:', e);
      throw new Error(e.message || String(e));
    }
  })();
  
  return orgPromise;
}

function getOrgFieldForItem(item: any, tableHint?: string): 'org_id' | 'organization_id' {
  if (tableHint) {
    if (tableHint === 'requirements' || tableHint === 'requirement_history') {
      return 'org_id';
    }
    return 'organization_id';
  }

  // Fallback: auto-detect based on keys in the object (supports both camelCase and snake_case)
  if (item && typeof item === 'object') {
    // Unique keys for Requirement
    if (
      'serial_number' in item || 'serialNumber' in item ||
      'source' in item || 
      'internal_source_detail' in item || 'internalSourceDetail' in item ||
      'link_url' in item || 'linkUrl' in item ||
      'customer_name' in item || 'customerName' in item
    ) {
      return 'org_id';
    }
    // Unique keys for RequirementHistory
    if (
      'requirement_id' in item || 'requirementId' in item ||
      'timestamp' in item || 
      'note' in item
    ) {
      return 'org_id';
    }
  }

  return 'organization_id';
}

export async function injectOrgId(data: any, tableHint?: string): Promise<any> {
  const orgId = await getOrganizationId();
  if (Array.isArray(data)) {
    data.forEach(item => { 
      const field = getOrgFieldForItem(item, tableHint);
      if (field === 'org_id') {
        item.org_id = orgId;
        delete item.organization_id;
        delete item.organizationId;
      } else {
        item.organization_id = orgId;
        delete item.org_id;
        delete item.orgId;
      }
    });
  } else {
    const field = getOrgFieldForItem(data, tableHint);
    if (field === 'org_id') {
      data.org_id = orgId;
      delete data.organization_id;
      delete data.organizationId;
    } else {
      data.organization_id = orgId;
      delete data.org_id;
      delete data.orgId;
    }
  }
  return data;
}

export function clearOrganizationCache() {
  localStorage.removeItem('current_org_id');
  orgPromise = null;
}

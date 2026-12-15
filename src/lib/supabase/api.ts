import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError, classifyError } from '@/lib/errors';
import type { DeskApi } from '@/lib/offline/sync';
import type { CheckinRec, Minister, RoleInfo, ServerSnapshot, ServiceInfo, ServiceType } from '@/lib/types';

type Res<T> = { data: T | null; error: unknown };

/** Run a request; if the login has expired, refresh it once and retry. Always throws an ApiError. */
async function call<T>(client: SupabaseClient, fn: () => PromiseLike<Res<T>>): Promise<T | null> {
  const attempt = async () => {
    let res: Res<T>;
    try { res = await fn(); } catch (e) { throw classifyError(e); }
    if (res.error) throw classifyError(res.error);
    return res.data;
  };
  try {
    return await attempt();
  } catch (e) {
    if (e instanceof ApiError && e.kind === 'auth') {
      const { error } = await client.auth.refreshSession().catch((x) => ({ error: x }));
      if (!error) return attempt();
    }
    throw e;
  }
}

export function createDeskApi(client: SupabaseClient): DeskApi {
  return {
    async checkIn(op) {
      const row = await call<{ id: string; checked_in_at: string; checked_out_at: string | null; tags_taken: number; tags_returned: number }>(client, () =>
        client.rpc('check_in', {
          p_id: op.id, p_service: op.service_id, p_minister: op.minister_id,
          p_role_ids: op.role_ids, p_tags: op.tags, p_at: op.at, p_device: op.device,
        }));
      if (!row?.id) throw new ApiError('network', 'network', 'Empty reply from the server.');
      return row;
    },
    async checkOut(checkinId, tagsReturned, at) {
      await call(client, () => client.rpc('check_out', { p_checkin: checkinId, p_tags_returned: tagsReturned, p_at: at }));
    },
    async findCheckinId(serviceId, ministerId) {
      const row = await call<{ id: string } | null>(client, () =>
        client.from('checkins').select('id').eq('service_id', serviceId).eq('minister_id', ministerId).maybeSingle());
      return row?.id ?? null;
    },
  };
}

/** Everything the desk needs, in one go. The roster is cached even when no service is open. */
export async function fetchSnapshot(client: SupabaseClient): Promise<ServerSnapshot> {
  const [service, ministers, roles, usualRows] = await Promise.all([
    call<ServiceInfo | null>(client, () =>
      client.from('services').select('id,title,type,service_date,initial_tag_count,status').eq('status', 'open').maybeSingle()),
    call<Minister[]>(client, () => client.from('ministers').select('id,full_name').eq('status', 'active').order('full_name')),
    call<{ id: string; name: string; sub_department_id: string; sub_departments: { name: string } | { name: string }[] | null }[]>(
      client, () => client.from('roles').select('id,name,sub_department_id,sub_departments(name)')),
    call<{ minister_id: string; role_id: string }[]>(client, () => client.from('minister_roles').select('minister_id,role_id')),
  ]);

  let checkins: CheckinRec[] = [];
  if (service) {
    const rows = await call<(Omit<CheckinRec, 'role_ids' | 'pending'> & { checkin_roles: { role_id: string }[] })[]>(
      client, () => client.from('checkins')
        .select('id,service_id,minister_id,checked_in_at,checked_out_at,tags_taken,tags_returned,checkin_roles(role_id)')
        .eq('service_id', service.id));
    checkins = (rows ?? []).map(({ checkin_roles, ...c }) => ({ ...c, role_ids: checkin_roles.map((r) => r.role_id) }));
  }

  const usual: Record<string, string[]> = {};
  for (const r of usualRows ?? []) (usual[r.minister_id] ??= []).push(r.role_id);

  const roleList: RoleInfo[] = (roles ?? [])
    .map((r) => {
      const sd = Array.isArray(r.sub_departments) ? r.sub_departments[0] : r.sub_departments;
      return { id: r.id, name: r.name, sub_department_id: r.sub_department_id, sub_department: sd?.name ?? '' };
    })
    .sort((a, b) => a.sub_department.localeCompare(b.sub_department) || a.name.localeCompare(b.name));

  return {
    service: service ?? null, ministers: ministers ?? [], roles: roleList,
    usual, checkins, syncedAt: new Date().toISOString(),
  };
}

export type TagCountResult = {
  tags_at_desk: number; expected_at_desk: number; deviation: number; threshold: number; flagged: boolean;
};

export async function recordTagCount(client: SupabaseClient, serviceId: string, counted: number): Promise<TagCountResult> {
  const row = await call<TagCountResult>(client, () => client.rpc('record_tag_count', { p_service: serviceId, p_counted: counted }));
  if (!row) throw new ApiError('network', 'network', 'Empty reply from the server.');
  return row;
}

export async function openService(client: SupabaseClient, type: ServiceType, initialTags: number, title?: string) {
  return call<ServiceInfo>(client, () => client.rpc('open_service', { p_type: type, p_initial_tags: initialTags, p_title: title ?? null }));
}

export type CloseSummary = {
  no_signout: number; tag_outstanding: number; tags_outstanding_total: number;
  final_count: (TagCountResult & { id: string }) | null;
};

export async function closeService(client: SupabaseClient, serviceId: string, finalCount: number | null) {
  return call<CloseSummary>(client, () => client.rpc('close_service', { p_service: serviceId, p_final_tag_count: finalCount }));
}

export type Profile = { app_role: 'desk' | 'sub_leader' | 'team_leader' | 'admin'; display_name: string; sub_department_id: string | null };

export async function fetchProfile(client: SupabaseClient, userId: string): Promise<Profile | null> {
  return call<Profile | null>(client, () =>
    client.from('profiles').select('app_role,display_name,sub_department_id').eq('user_id', userId).eq('active', true).maybeSingle());
}

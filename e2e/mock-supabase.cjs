// TEST ONLY: an in-memory stand-in for the Supabase REST/auth API, used by e2e/smoke.cjs.
// It mirrors the behaviour of the real database functions closely enough to exercise the UI
// and the offline queue (idempotent check_in/check_out, one visit per person, tag arithmetic).
// The real SQL is tested separately in supabase/tests/.

const ORIGIN = 'https://mock.supabase.test';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = () => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u-desk', role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;

function createMock({ role = 'desk' } = {}) {
  const state = {
    user: { id: 'u-desk', email: 'desk@example.org', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() },
    profile: { app_role: role, display_name: 'Desk One', sub_department_id: null },
    service: { id: 's1', title: 'Sunday', type: 'sunday', service_date: '2026-12-20', initial_tag_count: 100, status: 'open' },
    sds: [{ id: 'sd1', name: 'Captains' }, { id: 'sd2', name: 'Lieutenants' }, { id: 'sd3', name: 'Sergeants' }],
    roles: [], ministers: [], usual: [], checkins: [], tagCounts: [],
    log: [], down: false, rpcCount: 0,
  };
  const names = ['Amina Nakato', 'Brian Okello', 'Charity Namuli', 'David Ssebunya', 'Esther Achieng', 'Faith Nansubuga', 'Grace Atim', 'Hassan Mukasa'];
  names.forEach((n, i) => state.ministers.push({ id: `m${i + 1}`, full_name: n }));
  state.sds.forEach((sd) => ['Registration', 'Welfare', 'Teacher'].forEach((r) => state.roles.push({ id: `${sd.id}-${r}`, name: r, sub_department_id: sd.id, sub_departments: { name: sd.name } })));
  state.usual.push({ minister_id: 'm1', role_id: 'sd1-Registration' });

  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  const json = (route, status, body) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const bad = (route, code, message) => json(route, 400, { code: 'P0001', message: `${code}: ${message}`, details: null, hint: null });

  async function handle(route) {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (state.down) return route.abort('internetdisconnected');
    const url = new URL(req.url());
    const path = url.pathname;
    const body = req.postData() ? JSON.parse(req.postData()) : {};

    if (path === '/auth/v1/token') {
      return json(route, 200, { access_token: jwt(), token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user: state.user });
    }
    if (path === '/auth/v1/user') return json(route, 200, state.user);
    if (path === '/auth/v1/logout') return route.fulfill({ status: 204, headers: cors });

    if (path === '/rest/v1/profiles') return json(route, 200, state.profile ? [state.profile] : []);
    if (path === '/rest/v1/services') return json(route, 200, state.service && state.service.status === 'open' ? [state.service] : []);
    if (path === '/rest/v1/ministers') return json(route, 200, state.ministers);
    if (path === '/rest/v1/roles') return json(route, 200, state.roles);
    if (path === '/rest/v1/minister_roles') return json(route, 200, state.usual);
    if (path === '/rest/v1/checkins') {
      const sid = url.searchParams.get('service_id');
      const mid = url.searchParams.get('minister_id');
      let rows = state.checkins.filter((c) => (!sid || c.service_id === sid.replace('eq.', '')) && (!mid || c.minister_id === mid.replace('eq.', '')));
      rows = rows.map((c) => ({ ...c, checkin_roles: c.role_ids.map((r) => ({ role_id: r })) }));
      return json(route, 200, rows);
    }
    if (path === '/rest/v1/v_followup_queue') return json(route, 200, []);

    if (path === '/rest/v1/rpc/check_in') {
      state.rpcCount++;
      state.log.push(['check_in', body.p_id, body.p_minister]);
      if (!state.service || state.service.status !== 'open') return bad(route, 'service_not_open', 'this service is closed or does not exist');
      if (!body.p_role_ids || body.p_role_ids.length === 0) return bad(route, 'no_role', 'choose at least one role');
      const existing = state.checkins.find((c) => c.service_id === body.p_service && c.minister_id === body.p_minister);
      if (existing) return json(route, 200, existing);
      const row = {
        id: body.p_id, service_id: body.p_service, minister_id: body.p_minister, checked_in_at: body.p_at, checked_out_at: null,
        tags_taken: body.p_tags, tags_returned: 0, role_ids: body.p_role_ids,
      };
      state.checkins.push(row);
      return json(route, 200, row);
    }
    if (path === '/rest/v1/rpc/check_out') {
      state.rpcCount++;
      state.log.push(['check_out', body.p_checkin]);
      const row = state.checkins.find((c) => c.id === body.p_checkin);
      if (!row) return bad(route, 'checkin_not_found', 'unknown visit, or the service is already closed');
      if (!row.checked_out_at) {
        if (body.p_tags_returned > row.tags_taken) return json(route, 400, { code: '23514', message: 'violates check constraint "returned_not_more_than_taken"' });
        row.checked_out_at = body.p_at; row.tags_returned = body.p_tags_returned ?? row.tags_taken;
      }
      return json(route, 200, row);
    }
    if (path === '/rest/v1/rpc/open_service') {
      if (state.service && state.service.status === 'open') return bad(route, 'service_already_open', 'close the open service first');
      state.service = { id: 's2', title: body.p_title || (body.p_type[0].toUpperCase() + body.p_type.slice(1)), type: body.p_type, service_date: '2026-12-20', initial_tag_count: body.p_initial_tags, status: 'open' };
      state.checkins = [];
      return json(route, 200, state.service);
    }
    if (path === '/rest/v1/rpc/close_service') {
      const cs = state.checkins.filter((c) => c.service_id === body.p_service);
      const noSign = cs.filter((c) => !c.checked_out_at).length;
      const tagOut = cs.filter((c) => c.checked_out_at && c.tags_returned < c.tags_taken).length;
      state.service.status = 'closed';
      return json(route, 200, { no_signout: noSign, tag_outstanding: tagOut, tags_outstanding_total: cs.reduce((n, c) => n + c.tags_taken - c.tags_returned, 0), final_count: null });
    }
    if (path === '/rest/v1/rpc/record_tag_count') {
      const out = state.checkins.reduce((n, c) => n + c.tags_taken - c.tags_returned, 0);
      const expected = state.service.initial_tag_count - out;
      const dev = expected - body.p_counted;
      const threshold = Math.max(5, Math.ceil(0.05 * state.service.initial_tag_count));
      const row = { id: 't1', service_id: body.p_service, tags_at_desk: body.p_counted, expected_at_desk: expected, deviation: dev, threshold, flagged: Math.abs(dev) > threshold };
      state.tagCounts.push(row);
      return json(route, 200, row);
    }
    return json(route, 404, { message: `mock: unhandled ${req.method()} ${path}` });
  }

  return { state, handle, ORIGIN };
}

module.exports = { createMock, ORIGIN };

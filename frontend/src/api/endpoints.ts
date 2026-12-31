import {
  api, downloadFile, getStoredVisitorUser, type VisitorTokenBundle, type VisitorUser,
} from './http';
import { cacheKeys, cacheSet, cachedGet, primeMedia } from '../lib/offline';
import type {
  AdminArea,
  AdminChunk,
  AdminDoc,
  AdminReport,
  AdminUser,
  ApiKey,
  AreaPublic,
  AreaSettings,
  Attraction,
  AuditEntry,
  AsrTranscript,
  AvatarInfo,
  ChatHistoryItem,
  ChatHistoryTurn,
  ChunkDetail,
  CloneTask,
  DashboardData,
  EmotionResult,
  GuideAvatar,
  GuideComboInput,
  GuideConfig,
  GuideOptions,
  GuidePersona,
  Hit,
  ImportDraft,
  ImportMeta,
  ImportPublishResult,
  ImportTask,
  LocateRecord,
  LocateResult,
  LoginResponse,
  LlmSettings,
  LlmSettingsPatch,
  LlmTestResult,
  MetaInfo,
  Narration,
  Overview,
  ProactiveLog,
  ProactiveResult,
  ProgressResult,
  RecommendResult,
  RoutePlan,
  RouteStateResult,
  Scene,
  SearchTestResult,
  SkillInfo,
  SystemUser,
  VoiceInfo,
  VoiceList,
  VoiceProviderStatus,
  VoiceSettingsPatch,
} from './types';

export interface VoicePreview {
  text: string;
  voice_id: string;
  speed: number;
  expression: string;
  note: string;
}

export interface TrialQuota {
  logged_in: boolean;
  limited: boolean;
  day: string;
  limit: number | null;
  used: number;
  remaining: number | null;
  requires_login: boolean;
}

export interface TrialSetting {
  daily_limit: number;
  source?: string;
  updated_by?: string;
  updated_at?: string;
  default_limit?: number;
}

export interface GuestUserAccount {
  id: number;
  username: string;
  email?: string | null;
  status: string;
  created_at?: string;
  last_login_at?: string | null;
}

export interface GuestUserList {
  items: GuestUserAccount[];
  total: number;
  limit: number;
  offset: number;
}

export const guestApi = {
  register: (body: { username?: string; email?: string; password: string }) =>
    api<VisitorTokenBundle>('/api/auth/guest/register', { method: 'POST', body, auth: false }),
  login: (body: { account: string; password: string }) =>
    api<VisitorTokenBundle>('/api/auth/guest/login', { method: 'POST', body, auth: false }),
  refresh: (refreshToken: string) =>
    api<VisitorTokenBundle>('/api/auth/guest/refresh', {
      method: 'POST', body: { refresh_token: refreshToken }, auth: false,
    }),
  logout: () => api<{ logged_out: boolean }>('/api/auth/guest/logout', { method: 'POST' }),
  me: () => api<VisitorUser>('/api/auth/guest/me'),
};

export const publicApi = {
  scenes: () => cachedGet(cacheKeys.scenes(), async () => {
    const data = await api<Scene[]>('/api/public/scenes');
    // 在线时顺带把景区背景图存入 Cache Storage，断网后仍能显示已缓存景区的背景。
    void primeMedia(data.map((item) => item.background_url));
    return data;
  }),
  areas: () => cachedGet(cacheKeys.areas(), () => api<AreaPublic[]>('/api/public/areas')),
  attractions: (areaId: string) => cachedGet(
    cacheKeys.attractions(areaId),
    () => api<Attraction[]>(`/api/public/areas/${encodeURIComponent(areaId)}/attractions`),
  ),
  attraction: (attractionId: string) => cachedGet(
    cacheKeys.attraction(attractionId),
    () => api<Attraction>(`/api/public/attractions/${encodeURIComponent(attractionId)}`),
  ),
  avatar: (areaId: string) => api<AvatarInfo>(`/api/public/areas/${encodeURIComponent(areaId)}/avatar`),

  recommend: (body: {
    area_id: string;
    session_id?: string;
    interests?: string[];
    duration_min?: number;
    pace?: string;
    start_attraction_id?: string;
  }) => api<RecommendResult>('/api/public/routes/recommend', { method: 'POST', body }),
  selectRoute: (routeId: string) => api<RoutePlan>(`/api/public/routes/${routeId}/select`, { method: 'POST' }),
  narration: (routeId: string) => api<Narration>(`/api/public/routes/${routeId}/narration`),
  routeState: (routeId: string) => api<RouteStateResult>(`/api/public/routes/${routeId}/state`),
  progress: (routeId: string, action: string, index?: number) =>
    api<ProgressResult>(`/api/public/routes/${routeId}/progress`, {
      method: 'POST',
      body: index === undefined ? { action } : { action, index },
    }),

  locate: (body: { area_id: string; mode?: string; attraction_id?: string | null; code?: string | null; route_id?: string | null }) =>
    api<LocateResult>('/api/public/locate', { method: 'POST', body }),
  routesMine: (areaId?: string) =>
    api<{ items: RoutePlan[] }>(`/api/public/routes/mine${qs({ area_id: areaId })}`),
  locateHistory: (areaId?: string) =>
    api<{ items: LocateRecord[] }>(`/api/public/locate/history${qs({ area_id: areaId })}`),

  chunk: (chunkId: number) => cachedGet(
    cacheKeys.chunk(chunkId),
    () => api<ChunkDetail>(`/api/public/chunks/${chunkId}`),
  ),
  search: (body: { area_id: string; q: string; top_k?: number }) =>
    api<{ qa_id: number; hits: Hit[] }>('/api/public/search', { method: 'POST', body }),

  emotion: (body: { text: string; area_id?: string; qa_id?: number; session_id?: string }) =>
    api<EmotionResult>('/api/public/emotion/analyze', { method: 'POST', body }),
  feedback: (qaId: number, content: string) => api('/api/public/feedback', { method: 'POST', body: { qa_id: qaId, content } }),
  reaction: (body: { reaction: string; area_id?: string; qa_id?: number | null; session_id: string; emoji?: string }) =>
    api('/api/public/reactions', { method: 'POST', body }),
  voicePreview: (areaId: string, text: string) =>
    api<VoicePreview>('/api/public/voice/preview', { method: 'POST', body: { area_id: areaId, text } }),
  transcribe: (blob: Blob, filename = 'speech.webm') => {
    const form = new FormData();
    form.append('file', blob, filename);
    return api<AsrTranscript>('/api/public/asr/transcribe', { method: 'POST', body: form });
  },
  trialQuota: () => api<TrialQuota>('/api/public/trial/quota'),
  voiceAudio: (body: { area_id: string; text: string; speed?: number }) =>
    api<Response>('/api/public/voice/audio', { method: 'POST', body, raw: true }),
  voiceAnswer: (body: { area_id: string; text: string; voice_id?: string; speed?: number }) =>
    api<Response>('/api/public/voice/answer', { method: 'POST', body, raw: true }),
  guideOptions: (areaId: string) => cachedGet(cacheKeys.guideOptions(areaId), async () => {
    const data = await api<GuideOptions>(`/api/public/areas/${encodeURIComponent(areaId)}/guide-options`);
    void primeMedia([data.area?.background_url]);
    return data;
  }),
  guideConfig: (areaId: string) => {
    // 账号配置按 游客 id + 景区 缓存，换账号登录不会读到上一位游客的缓存。
    const userId = getStoredVisitorUser()?.id ?? 0;
    return cachedGet(
      cacheKeys.guideConfig(userId, areaId),
      () => api<GuideConfig>(`/api/public/areas/${encodeURIComponent(areaId)}/guide-config`),
    );
  },
  saveGuideConfig: async (areaId: string, body: GuideComboInput) => {
    const saved = await api<GuideConfig>(`/api/public/areas/${encodeURIComponent(areaId)}/guide-config`, {
      method: 'PUT', body,
    });
    // 保存成功后同步更新离线缓存，断网重开仍能看到上次保存的搭配。
    const userId = getStoredVisitorUser()?.id ?? 0;
    cacheSet(cacheKeys.guideConfig(userId, areaId), saved);
    return saved;
  },
  voiceSample: async (body: { area_id: string; voice_id: string; text?: string }): Promise<Blob> => {
    const response = await api<Response>('/api/public/voice/sample', {
      method: 'POST', body, raw: true,
    });
    return response.blob();
  },
  chatHistory: (areaId?: string) =>
    api<{ items: ChatHistoryItem[] }>(`/api/public/chat/history${qs({ area_id: areaId })}`),
  chatHistoryTurns: (sessionId: string, areaId: string) =>
    api<{ session_id: string; area_id: string; turns: ChatHistoryTurn[] }>(
      `/api/public/chat/history/${encodeURIComponent(sessionId)}${qs({ area_id: areaId })}`),
  deleteChatHistory: (sessionId: string, areaId: string) =>
    api<{ deleted: number; session_id: string }>(
      `/api/public/chat/history/${encodeURIComponent(sessionId)}${qs({ area_id: areaId })}`,
      { method: 'DELETE' }),

  switchScene: (body: { to_area_id: string; from_area_id?: string | null; session_id: string }) =>
    api<{ area: AreaPublic; scene: Scene }>('/api/public/scenes/switch', { method: 'POST', body }),

  proactiveTrigger: (body: { area_id: string; session_id: string; attraction_id?: string; route_id?: string; dwell_sec?: number }) =>
    api<ProactiveResult>('/api/public/proactive/trigger', { method: 'POST', body }),
  proactiveRespond: (logId: number, action: string) =>
    api<{ id: number; status: string }>(`/api/public/proactive/${logId}/respond`, { method: 'POST', body: { action } }),
  proactivePref: () => api<{ enabled: boolean }>('/api/public/proactive/pref'),

  session: (sessionId: string) => api(`/api/public/sessions/${encodeURIComponent(sessionId)}`),
};

export interface DocQuery {
  area_id?: string;
  status?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

function qs(params: Record<string, string | number | undefined | null>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
  }
  const text = query.toString();
  return text ? `?${text}` : '';
}

export const adminApi = {
  login: (username: string, password: string) =>
    api<LoginResponse>('/api/admin/login', { method: 'POST', body: { username, password }, auth: false }),
  me: () => api<AdminUser>('/api/admin/me'),
  overview: () => api<Overview>('/api/admin/overview'),
  meta: () => api<MetaInfo>('/api/admin/meta'),
  llmSettings: () => api<LlmSettings>('/api/admin/settings/llm'),
  patchLlmSettings: (body: LlmSettingsPatch) =>
    api<LlmSettings>('/api/admin/settings/llm', { method: 'PATCH', body }),
  testLlmSettings: (body: LlmSettingsPatch) =>
    api<LlmTestResult>('/api/admin/settings/llm/test', { method: 'POST', body }),
  voiceSettings: () => api<VoiceProviderStatus>('/api/admin/settings/voice'),
  patchVoiceSettings: (body: VoiceSettingsPatch) =>
    api<VoiceProviderStatus>('/api/admin/settings/voice', { method: 'PATCH', body }),
  dashboard: (areaId?: string, days?: number) => api<DashboardData>(`/api/admin/dashboard${qs({ area_id: areaId, days })}`),

  docs: (query: DocQuery = {}) => api<AdminDoc[]>(`/api/admin/docs${qs({ ...query })}`),
  uploadDoc: (form: FormData) => api<AdminDoc>('/api/admin/docs', { method: 'POST', body: form }),
  docChunks: (docId: number, limit = 200, offset = 0) =>
    api<AdminChunk[]>(`/api/admin/docs/${docId}/chunks${qs({ limit, offset })}`),
  chunkPreview: (form: FormData) => api<{ chunks: unknown[] }>('/api/admin/chunk/preview', { method: 'POST', body: form }),
  patchChunk: (chunkId: number, body: { status?: string; title?: string; content?: string }) =>
    api<{ chunk: AdminChunk }>(`/api/admin/chunks/${chunkId}`, { method: 'PATCH', body }),
  batchChunks: (ids: number[], status: string) =>
    api<{ updated: number }>('/api/admin/chunks/batch', { method: 'POST', body: { ids, status } }),
  rechunkDoc: (docId: number, body: { strategy?: string; max_chars?: number; pair_sentences?: boolean; activate?: boolean }) =>
    api(`/api/admin/docs/${docId}/rechunk`, { method: 'POST', body }),
  deleteDoc: (docId: number) => api(`/api/admin/docs/${docId}`, { method: 'DELETE' }),

  areas: () => api<AdminArea[]>('/api/admin/areas'),
  createArea: (body: { name: string; tag?: string }) => api<AdminArea>('/api/admin/areas', { method: 'POST', body }),
  updateArea: (areaId: string, body: {
    name?: string; tag?: string; level?: string; intro?: string; theme_color?: string;
  }) => api<AdminArea>(`/api/admin/areas/${encodeURIComponent(areaId)}`, { method: 'PATCH', body }),
  uploadAreaBackground: (areaId: string, file: File) => {
    const form = new FormData();
    form.append('file', file, file.name);
    return api<{ area_id: string; background_url: string; stored_url?: string; bytes: number }>(
      `/api/admin/areas/${encodeURIComponent(areaId)}/background`, { method: 'POST', body: form });
  },
  deleteAreaBackground: (areaId: string) =>
    api<{ area_id: string; background_url: string }>(
      `/api/admin/areas/${encodeURIComponent(areaId)}/background`, { method: 'DELETE' }),
  areaSettings: (areaId: string) => api<AreaSettings>(`/api/admin/areas/${areaId}/settings`),
  patchAreaSettings: (areaId: string, body: { enabled?: boolean; welcome_text?: string; scene_label?: string }) =>
    api<AreaSettings>(`/api/admin/areas/${areaId}/settings`, { method: 'PATCH', body }),
  searchTest: (areaId: string, q: string, topK = 5) =>
    api<SearchTestResult>('/api/admin/search-test', { method: 'POST', body: { area_id: areaId, q, top_k: topK } }),

  avatars: () => api<AvatarInfo[]>('/api/admin/avatars'),
  createAvatar: (body: Partial<AvatarInfo> & { area_id: string; name: string }) =>
    api<AvatarInfo>('/api/admin/avatars', { method: 'POST', body }),
  patchAvatar: (avatarId: number, body: Partial<AvatarInfo>) =>
    api<AvatarInfo>(`/api/admin/avatars/${avatarId}`, { method: 'PATCH', body }),
  activateAvatar: (avatarId: number) => api(`/api/admin/avatars/${avatarId}/activate`, { method: 'POST' }),
  deleteAvatar: (avatarId: number) => api(`/api/admin/avatars/${avatarId}`, { method: 'DELETE' }),

  avatarCatalog: () => api<{ items: GuideAvatar[] }>('/api/admin/avatar-catalog'),
  patchAvatarCatalog: (avatarId: string, body: Partial<GuideAvatar>) =>
    api<GuideAvatar>(`/api/admin/avatar-catalog/${encodeURIComponent(avatarId)}`, {
      method: 'PATCH', body,
    }),
  personas: () => api<{ items: GuidePersona[] }>('/api/admin/personas'),
  createPersona: (body: {
    name: string; description?: string; system_prompt: string; tags?: string;
    enabled?: boolean; sort_order?: number;
  }) => api<GuidePersona>('/api/admin/personas', { method: 'POST', body }),
  patchPersona: (personaId: string, body: Partial<GuidePersona>) =>
    api<GuidePersona>(`/api/admin/personas/${encodeURIComponent(personaId)}`, {
      method: 'PATCH', body,
    }),
  deletePersona: (personaId: string) =>
    api<{ deleted: string }>(`/api/admin/personas/${encodeURIComponent(personaId)}`, {
      method: 'DELETE',
    }),
  areaMaterials: (areaId: string) =>
    api<{
      area_id: string; area: AreaPublic;
      avatars: (GuideAvatar & { selected: boolean; available: boolean })[];
      voices: (VoiceInfo & { selected: boolean; available: boolean })[];
      personas: (GuidePersona & { selected: boolean; available: boolean })[];
      default: GuideComboInput;
    }>(`/api/admin/areas/${encodeURIComponent(areaId)}/materials`),
  saveAreaMaterials: (areaId: string, body: {
    avatar_ids: string[]; voice_ids: string[]; persona_ids: string[];
    default: GuideComboInput;
  }) => api<unknown>(`/api/admin/areas/${encodeURIComponent(areaId)}/materials`, {
    method: 'PUT', body,
  }),

  voices: () => api<VoiceList>('/api/admin/voices'),
  importVoice: (body: { name: string; speaker_id: string; speaker_kind: string; authorized: boolean }) =>
    api<VoiceInfo>('/api/admin/voices/import', { method: 'POST', body }),
  createLocalVoice: (form: FormData) =>
    api<VoiceInfo>('/api/admin/voices/local', { method: 'POST', body: form }),
  trainVoice: (form: FormData) => api<VoiceInfo>('/api/admin/voices/train', { method: 'POST', body: form }),
  activateVoice: (voiceId: string, areaId: string) =>
    api<{ avatar_id: number; area_id: string; voice_id: string }>(`/api/admin/voices/${encodeURIComponent(voiceId)}/activate`, {
      method: 'POST', body: { area_id: areaId },
    }),
  deleteVoice: (voiceId: string) =>
    api<{ deleted: boolean; id: string; name: string }>(`/api/admin/voices/${encodeURIComponent(voiceId)}`, {
      method: 'DELETE',
    }),
  checkVoice: (voiceId: string) =>
    api<{ id: string; speaker_id: string; status: number | null; model_type?: number; message: string }>(
      `/api/admin/voices/${encodeURIComponent(voiceId)}/check`, { method: 'POST' },
    ),
  patchVoice: (voiceId: string, body: { name?: string; enabled?: boolean }) =>
    api<VoiceInfo>(`/api/admin/voices/${encodeURIComponent(voiceId)}`, {
      method: 'PATCH', body,
    }),
  previewVoice: async (voiceId: string, text: string): Promise<Blob> => {
    const response = await api<Response>(`/api/admin/voices/${encodeURIComponent(voiceId)}/preview`, {
      method: 'POST', body: { text }, raw: true,
    });
    return response.blob();
  },

  skills: () => api<SkillInfo[]>('/api/admin/skills'),
  setSkillEnabled: (name: string, enabled: boolean) =>
    api<SkillInfo>(`/api/admin/skills/${encodeURIComponent(name)}`, { method: 'PATCH', body: { enabled } }),

  cloneTasks: () => api<CloneTask[]>('/api/admin/clone/tasks'),
  createCloneTask: (form: FormData) => api<CloneTask>('/api/admin/clone/tasks', { method: 'POST', body: form }),
  cancelCloneTask: (taskId: number) => api(`/api/admin/clone/tasks/${taskId}/cancel`, { method: 'POST' }),
  deleteCloneTask: (taskId: number) => api(`/api/admin/clone/tasks/${taskId}`, { method: 'DELETE' }),

  reports: () => api<AdminReport[]>('/api/admin/reports'),
  createReport: (body: { area_id?: string; start_date?: string; end_date?: string; compare?: boolean; save?: boolean }) =>
    api<AdminReport>('/api/admin/reports', { method: 'POST', body }),
  report: (reportId: number) => api<AdminReport>(`/api/admin/reports/${reportId}`),
  exportReport: (reportId: number, format: 'csv' | 'json') =>
    downloadFile(`/api/admin/reports/${reportId}/export?format=${format}`, `report-${reportId}.${format}`),

  statsHot: (limit = 10, areaId?: string) => api<{ total: number; distinct: number; today: number; rows: { q: string; count: number }[] }>(`/api/admin/stats/hot${qs({ limit, area_id: areaId })}`),
  statsQuestions: () => api<unknown[]>('/api/admin/stats/questions'),

  users: () => api<SystemUser[]>('/api/admin/users'),
  createUser: (body: { username: string; password: string; role: string }) => api<SystemUser>('/api/admin/users', { method: 'POST', body }),
  patchUser: (userId: number, body: { role?: string; status?: string; password?: string }) =>
    api<SystemUser>(`/api/admin/users/${userId}`, { method: 'PATCH', body }),
  deleteUser: (userId: number) => api(`/api/admin/users/${userId}`, { method: 'DELETE' }),

  transcribe: (blob: Blob, filename = 'speech.webm') => {
    const form = new FormData();
    form.append('file', blob, filename);
    return api<AsrTranscript>('/api/admin/asr/transcribe', { method: 'POST', body: form });
  },

  guestUsers: (params: { q?: string; status?: string; limit?: number; offset?: number } = {}) =>
    api<GuestUserList>(`/api/admin/guest-users${qs(params)}`),
  patchGuestUser: (userId: number, body: { status?: string; password?: string }) =>
    api<GuestUserAccount>(`/api/admin/guest-users/${userId}`, { method: 'PATCH', body }),
  resetGuestPassword: (userId: number, password: string) =>
    api<GuestUserAccount>(`/api/admin/guest-users/${userId}/reset-password`, {
      method: 'POST', body: { password },
    }),
  trialSetting: () => api<TrialSetting>('/api/admin/settings/trial'),
  patchTrialSetting: (dailyLimit: number) =>
    api<TrialSetting>('/api/admin/settings/trial', {
      method: 'PATCH', body: { daily_limit: dailyLimit },
    }),

  audit: (params: { limit?: number; actor?: string; action?: string } = {}) => api<AuditEntry[]>(`/api/admin/audit${qs(params)}`),

  apiKeys: () => api<ApiKey[]>('/api/admin/api-keys'),
  createApiKey: (body: { client_name: string; daily_limit?: number }) => api<ApiKey>('/api/admin/api-keys', { method: 'POST', body }),
  patchApiKey: (keyId: number, body: { status?: string; daily_limit?: number }) =>
    api<ApiKey>(`/api/admin/api-keys/${keyId}`, { method: 'PATCH', body }),

  feedback: (status?: string, limit = 100) => api<unknown[]>(`/api/admin/feedback${qs({ status, limit })}`),
  patchFeedback: (feedbackId: number, body: { status: string; note?: string }) =>
    api(`/api/admin/feedback/${feedbackId}`, { method: 'PATCH', body }),

  // ---- 第三阶段：资料自动导入 ----
  importMeta: () => api<ImportMeta>('/api/admin/imports/meta'),
  imports: (params: { area_id?: string; status?: string; limit?: number } = {}) =>
    api<{ items: ImportTask[] }>(`/api/admin/imports${qs(params)}`),
  importTask: (taskId: number) => api<ImportTask>(`/api/admin/imports/${taskId}`),
  uploadImport: (areaId: string, file: File) => {
    const form = new FormData();
    form.append('area_id', areaId);
    form.append('file', file, file.name);
    return api<ImportTask>('/api/admin/imports', { method: 'POST', body: form });
  },
  retryImport: (taskId: number) =>
    api<ImportTask>(`/api/admin/imports/${taskId}/retry`, { method: 'POST' }),
  publishImport: (taskId: number, draftIds?: number[]) =>
    api<ImportPublishResult>(`/api/admin/imports/${taskId}/publish`, {
      method: 'POST', body: draftIds ? { draft_ids: draftIds } : {},
    }),
  discardImport: (taskId: number) =>
    api<ImportTask>(`/api/admin/imports/${taskId}/discard`, { method: 'POST' }),
  patchImportDraft: (draftId: number, body: {
    title?: string; content?: string; fields?: Record<string, unknown>;
  }) => api<ImportDraft>(`/api/admin/drafts/${draftId}`, { method: 'PATCH', body }),
  discardImportDraft: (draftId: number) =>
    api<ImportDraft>(`/api/admin/drafts/${draftId}/discard`, { method: 'POST' }),
  restoreImportDraft: (draftId: number) =>
    api<ImportDraft>(`/api/admin/drafts/${draftId}/restore`, { method: 'POST' }),
  splitImportDraft: (draftId: number, at: number, title?: string) =>
    api<{ draft: ImportDraft; created: ImportDraft }>(`/api/admin/drafts/${draftId}/split`, {
      method: 'POST', body: title ? { at, title } : { at },
    }),
  mergeImportDrafts: (draftIds: number[], title?: string) =>
    api<ImportDraft>('/api/admin/drafts/merge', {
      method: 'POST', body: title ? { draft_ids: draftIds, title } : { draft_ids: draftIds },
    }),
};

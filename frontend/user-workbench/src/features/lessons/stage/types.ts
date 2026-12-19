export interface ModelConnectionItem {
  id: string;
  displayName?: string;
  providerType: string;
  providerLabel?: string;
  baseUrl?: string;
  modelName: string;
  enabled: boolean;
  isDefault?: boolean;
}

export interface ModelConnectionsListResult {
  connections?: ModelConnectionItem[];
}

export interface ProviderPreset {
  providerType: string;
  label?: string;
  defaultBaseUrl?: string;
  models?: string[];
}

export interface RecentRunItem {
  id: string;
  runId: string;
  goal?: string;
  status?: string;
  taskStatus?: string;
  createdAt?: string;
}

export const FALLBACK_CLOUD_PRESETS: ProviderPreset[] = [
  {
    providerType: 'DEEPSEEK',
    label: 'DeepSeek',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    models: ['deepseek-chat']
  },
  {
    providerType: 'OPENAI',
    label: 'OpenAI',
    defaultBaseUrl: 'https://api.openai.com/v1',
    models: ['gpt-4o-mini']
  },
  { providerType: 'CUSTOM_OPENAI', label: 'OpenAI Compatible', defaultBaseUrl: '', models: [] }
];

export function makeIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `lesson-${crypto.randomUUID()}`;
  }
  return `lesson-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

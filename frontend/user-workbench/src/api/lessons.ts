import { get as clientGet, post as clientPost } from './client';
import type { RequestOptions } from './runs';

const get = clientGet as <T>(path: string, options?: RequestOptions) => Promise<T>;
const post = clientPost as <T>(
  path: string,
  data?: unknown,
  options?: RequestOptions
) => Promise<T>;

export const BUILTIN_DEMO_CONNECTION_ID = 'builtin-demo-harness';

export interface StarterFileView {
  path: string;
  content: string;
  sha256: string;
}

export interface LimitsView {
  maxRounds: number;
  maxTools: number;
  maxSeconds: number;
  maxCostMicros?: number | null;
}

export interface LessonTemplateView {
  templateId: string;
  version: string;
  title: string;
  summary: string;
  goal: string;
  starterFile: StarterFileView;
  writeEnabled: boolean;
  readPaths: string[];
  writePaths: string[];
  roleScopes: Record<string, string[]>;
  defaultLimits: LimitsView;
  templateDigest: string;
}

export interface PreviewStageView {
  id: string;
  label: string;
  mode: string;
  note: string;
}

export interface CostEstimateView {
  known: boolean;
  currency?: string | null;
  upperBoundMicros?: number | null;
  inputPricePer1m?: number | null;
  outputPricePer1m?: number | null;
  summary: string;
}

export interface LessonPreviewRequest {
  templateId: string;
  connectionId: string;
  locale?: string;
  maxRounds?: number | null;
  maxTools?: number | null;
  maxSeconds?: number | null;
  maxCostMicros?: number | null;
}

export interface LessonPreviewResponse {
  previewToken: string;
  expiresAt: string;
  templateDigest: string;
  templateId: string;
  templateVersion: string;
  goal: string;
  starterFile: StarterFileView;
  readPaths: string[];
  writePaths: string[];
  writeEnabled: boolean;
  isolationSummary: string;
  connectionId: string;
  connectionDisplayName: string;
  providerType: string;
  providerLabel: string;
  modelName: string;
  endpointCategory: 'CLOUD_BYOK' | 'LOCAL_OLLAMA' | 'BUILTIN_DEMO_HARNESS' | string;
  stages: PreviewStageView[];
  multiTurnPossible: boolean;
  outboundContentCategories: string[];
  costRangeOrUnknown: CostEstimateView;
  limits: LimitsView;
  retentionPolicy: string;
}

export interface LessonLaunchView {
  launchId: string;
  templateId: string;
  status: string;
  runId?: string | null;
  workspaceId?: string | null;
  version: number;
  failureCode?: string | null;
  allowedActions: string[];
  createdAt: string;
  updatedAt: string;
}

export const lessonsApi = {
  list: (locale?: string, options?: RequestOptions) =>
    get<LessonTemplateView[]>(
      `/lessons${locale ? `?locale=${encodeURIComponent(locale)}` : ''}`,
      options
    ),
  preview: (request: LessonPreviewRequest, options?: RequestOptions) =>
    post<LessonPreviewResponse>('/lessons/preview', request, options),
  launch: (previewToken: string, idempotencyKey: string, options?: RequestOptions) =>
    post<LessonLaunchView>(
      '/lessons/launches',
      { previewToken },
      {
        ...options,
        headers: {
          ...(options?.headers ?? {}),
          'Idempotency-Key': idempotencyKey
        }
      }
    ),
  listLaunches: (options?: RequestOptions) => get<LessonLaunchView[]>('/lessons/launches', options),
  getLaunch: (launchId: string, options?: RequestOptions) =>
    get<LessonLaunchView>(`/lessons/launches/${encodeURIComponent(launchId)}`, options)
};

import { get } from './client';

/** 0-Key 只读录制标本：纯读取，不创建任务、不写库、不触发模型外呼。 */
export const samplesApi = {
  list: () => get('/samples'),
  get: sampleId => get(`/samples/${encodeURIComponent(sampleId)}`),
  artifactPath: (sampleId, artifactRef) =>
    `/samples/${encodeURIComponent(sampleId)}/artifacts/${String(artifactRef)
      .split('/')
      .map(segment => encodeURIComponent(segment))
      .join('/')}`
};

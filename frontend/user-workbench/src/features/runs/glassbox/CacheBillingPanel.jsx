import { Alert, Box, Chip, Stack, Typography } from '@mui/material';
import { useI18n } from '../../../i18n/I18nProvider';
import { googleTokens } from '../../../theme/googleTheme';

const BLOCK_COUNT = 4;

function reportedVendor(models) {
  return models.filter(call => String(call?.cacheBillingSource || '').startsWith('VENDOR_API_'));
}

/**
 * 账单 A 的单字段求和：没有任何厂商实报值时保持「—」。
 *
 * <p>把「一个都没上报」折叠成 0 会在界面上伪造一次真实的零命中/零写入；只有确实上报过
 * （含显式 0）的字段才允许显示数值。
 */
function billValue(values) {
  const known = values.filter(value => value != null);
  return known.length === 0 ? '—' : known.reduce((total, value) => total + (Number(value) || 0), 0);
}

function shortSha(value) {
  return value ? `${String(value).slice(0, 10)}…` : '—';
}

/**
 * M4 P3 诚实双账单：账单 A 只读厂商实报字段，账单 B 只读本地前缀诊断。
 *
 * <p>厂商未上报时绝不把 localPrefixHitRatio 渲染成 A；本地断层光带也不反推厂商命中。
 */
export default function CacheBillingPanel({ models = [] }) {
  const { t } = useI18n();
  const vendor = reportedVendor(models);
  const prefixCalls = models.filter(call => call?.prefixSha256);
  const hit = billValue(vendor.map(call => call.vendorCacheHitTokens));
  const miss = billValue(vendor.map(call => call.vendorCacheMissTokens));
  const write = billValue(vendor.map(call => call.vendorCacheWriteTokens));
  const sources = [...new Set(vendor.map(call => call.cacheBillingSource))];

  return (
    <Stack spacing={1.25} data-testid="cache-billing-panel">
      <Box
        data-testid="microscope-p3-vendor"
        sx={{
          p: 1.25,
          borderRadius: 3,
          bgcolor: 'var(--wb-surface)',
          border: `1px solid ${googleTokens.outline}`
        }}
      >
        <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>
            {t('microPrimitive.cache.vendorTitle')}
          </Typography>
          {sources.map(source => (
            <Chip
              key={source}
              size="small"
              data-testid={`cache-vendor-source-${source}`}
              label={source}
            />
          ))}
        </Stack>
        {vendor.length === 0 ? (
          <Alert severity="info" sx={{ mt: 1 }} data-testid="cache-vendor-unreported">
            {t('microPrimitive.cache.vendorUnreported')}
            <Typography variant="caption" sx={{ display: 'block', mt: 0.4 }}>
              {t('microPrimitive.cache.vendorHonest')}
            </Typography>
          </Alert>
        ) : (
          <Stack direction="row" spacing={0.75} sx={{ mt: 0.75, flexWrap: 'wrap', rowGap: 0.5 }}>
            <Chip
              size="small"
              data-testid="cache-vendor-hit"
              label={`${t('microPrimitive.cache.hit')} ${hit}`}
            />
            <Chip
              size="small"
              data-testid="cache-vendor-miss"
              label={`${t('microPrimitive.cache.miss')} ${miss}`}
            />
            <Chip
              size="small"
              data-testid="cache-vendor-write"
              label={`${t('microPrimitive.cache.write')} ${write}`}
            />
          </Stack>
        )}
      </Box>

      <Box
        data-testid="microscope-p3-prefix"
        sx={{
          p: 1.25,
          borderRadius: 3,
          bgcolor: 'var(--wb-surface)',
          border: `1px solid ${googleTokens.outline}`
        }}
      >
        <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>
          {t('microPrimitive.cache.localTitle')}
        </Typography>
        {prefixCalls.length === 0 ? (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
            {t('microPrimitive.cache.localNotRecorded')}
          </Typography>
        ) : (
          <Stack spacing={0.8} sx={{ mt: 0.75 }}>
            {prefixCalls.map((call, index) => {
              const firstCall = call.localPrefixHitRatio == null;
              const matched = firstCall
                ? 0
                : Math.max(
                    0,
                    Math.min(BLOCK_COUNT, Math.round(call.localPrefixHitRatio * BLOCK_COUNT))
                  );
              return (
                <Box key={call.id || index} data-testid={`cache-prefix-${call.id || index}`}>
                  <Stack
                    direction="row"
                    spacing={0.6}
                    sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: 0.4 }}
                  >
                    <Typography variant="caption" sx={{ fontFamily: googleTokens.mono }}>
                      {shortSha(call.prefixSha256)}
                    </Typography>
                    <Chip
                      size="small"
                      label={
                        firstCall
                          ? t('microPrimitive.cache.localFirst')
                          : t('microPrimitive.cache.ratio', {
                              percent: Math.round(call.localPrefixHitRatio * 100)
                            })
                      }
                    />
                    {call.prefixBreakBlockIndex != null ? (
                      <Chip
                        size="small"
                        color="warning"
                        data-testid={`cache-prefix-break-${call.id || index}`}
                        label={t('microPrimitive.cache.localBreak', {
                          index: call.prefixBreakBlockIndex
                        })}
                      />
                    ) : (
                      !firstCall && (
                        <Chip
                          size="small"
                          color="success"
                          data-testid={`cache-prefix-full-${call.id || index}`}
                          label={t('microPrimitive.cache.localFullHit')}
                        />
                      )
                    )}
                  </Stack>
                  <Stack
                    direction="row"
                    spacing={0.4}
                    sx={{ mt: 0.45 }}
                    data-testid={`cache-prefix-band-${call.id || index}`}
                  >
                    {Array.from({ length: BLOCK_COUNT }, (_, blockIndex) => {
                      const inPrefix = !firstCall && blockIndex < matched;
                      // 断层块优先染红：断层标签与光带必须指向同一块，坏数据也不允许两处互相矛盾。
                      const tone =
                        blockIndex === call.prefixBreakBlockIndex
                          ? 'break'
                          : inPrefix
                            ? 'hit'
                            : 'gap';
                      return (
                        <Box
                          key={blockIndex}
                          data-testid={`cache-prefix-block-${call.id || index}-${blockIndex}`}
                          data-hit={inPrefix ? 'true' : 'false'}
                          data-tone={tone}
                          sx={{
                            height: 7,
                            flex: 1,
                            borderRadius: 999,
                            bgcolor:
                              tone === 'hit'
                                ? 'var(--wb-success-fg)'
                                : tone === 'break'
                                  ? 'var(--wb-error-fg)'
                                  : 'var(--wb-surface-subtle)'
                          }}
                        />
                      );
                    })}
                  </Stack>
                </Box>
              );
            })}
          </Stack>
        )}
      </Box>
    </Stack>
  );
}

/** 每次模型调用的紧凑双账单标签，供 LlmTracePanel 使用。 */
export function CacheBillingChips({ call }) {
  const { t } = useI18n();
  const reported = String(call?.cacheBillingSource || '').startsWith('VENDOR_API_');
  const firstCall = call?.localPrefixHitRatio == null;
  return (
    <>
      {reported ? (
        <Chip
          size="small"
          data-testid={`llm-vendor-cache-${call?.id || 'call'}`}
          label={`${call.cacheBillingSource} · ${call.vendorCacheHitTokens ?? '—'}`}
        />
      ) : (
        <Chip
          size="small"
          variant="outlined"
          data-testid={`llm-vendor-cache-${call?.id || 'call'}`}
          label={t('microPrimitive.cache.vendorUnreportedShort')}
        />
      )}
      {call?.prefixSha256 && (
        <Chip
          size="small"
          variant="outlined"
          data-testid={`llm-prefix-cache-${call?.id || 'call'}`}
          label={
            firstCall
              ? t('microPrimitive.cache.localFirstShort')
              : t('microPrimitive.cache.ratio', {
                  percent: Math.round(call.localPrefixHitRatio * 100)
                })
          }
        />
      )}
    </>
  );
}

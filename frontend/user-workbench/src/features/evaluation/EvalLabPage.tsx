import { useCallback, useMemo, useState } from 'react';
import { Box, Divider, Stack, Tab, Tabs, Typography } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import { usePageChrome } from '../../layout/pageChrome';
import { googleTokens } from '../../theme/googleTheme';
import { useI18n } from '../../i18n/I18nProvider';
import { useEvalLabMeta } from '../../hooks/useEvalLab';
import ArchitectureLensButton from '../architecture/ArchitectureLensButton';
import EvaluationBatchesPanel from './EvaluationBatchesPanel';
import DatasetManager from './DatasetManager';
import EvalRunsPanel from './EvalRunsPanel';
import BenchmarkHubPanel from './BenchmarkHubPanel';
import EvalAbComparePanel from './EvalAbComparePanel';
import EvalCaseDetailDrawer from './EvalCaseDetailDrawer';

type EvalLabTab = 'runs' | 'hub' | 'compare' | 'legacy';

interface EvalCategoryMeta {
  code: string;
  labelZh: string;
  labelEn: string;
}

interface EvalLabMetaResult {
  data?: {
    categories?: EvalCategoryMeta[];
    [key: string]: unknown;
  };
}

interface LaunchPackSelection {
  source: string;
  key: string;
}

/** 评测实验室：六类真实评测、Benchmark Hub、A/B 消融与经典底座回归。 */
export default function EvalLabPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const meta = useEvalLabMeta() as EvalLabMetaResult;
  const [tab, setTab] = useState<EvalLabTab>('runs');
  const [selectedCase, setSelectedCase] = useState<unknown>(null);
  const [initialLaunchPack, setInitialLaunchPack] = useState<LaunchPackSelection | null>(null);
  const consumeLaunch = useCallback(() => setInitialLaunchPack(null), []);
  usePageChrome({ trail: [{ label: t('nav.workspace') }, { label: t('nav.evaluations') }] });

  const categoryLabel = useMemo<Record<string, string>>(
    () =>
      Object.fromEntries(
        (meta.data?.categories ?? []).map(category => [
          category.code,
          `${category.labelZh} / ${category.labelEn}`
        ])
      ),
    [meta.data]
  );

  const runDataset = useCallback((source: string, key: string) => {
    setInitialLaunchPack({ source, key });
    setTab('runs');
  }, []);

  return (
    <Box
      sx={{
        overflowY: 'auto',
        overflowX: 'hidden',
        height: '100%',
        minWidth: 0,
        maxWidth: '100%'
      }}
    >
      <Box
        sx={{
          maxWidth: 'min(1240px, 100%)',
          mx: 'auto',
          px: { xs: 2, sm: 3 },
          py: { xs: 3, md: 4 },
          minWidth: 0,
          overflow: 'hidden'
        }}
      >
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1.5}
          sx={{
            mb: 2,
            justifyContent: 'space-between',
            alignItems: { sm: 'flex-start' },
            minWidth: 0,
            maxWidth: '100%'
          }}
        >
          <Box sx={{ minWidth: 0 }}>
            <Typography component="h1" sx={{ fontSize: 22, fontWeight: 500 }}>
              {t('evalLab.title')}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 860 }}>
              {t('evalLab.description')}
            </Typography>
          </Box>
          <ArchitectureLensButton topic="delivery-monitoring" />
        </Stack>

        <Tabs
          value={tab}
          variant="scrollable"
          scrollButtons="auto"
          allowScrollButtonsMobile
          onChange={(_, value: EvalLabTab) => setTab(value)}
          sx={{
            borderBottom: `1px solid ${googleTokens.outline}`,
            mb: 2.5,
            minWidth: 0,
            maxWidth: '100%',
            overflow: 'hidden'
          }}
        >
          <Tab value="runs" label={t('evalLab.tab.runs')} />
          <Tab value="hub" label={t('evalLab.tab.hub')} />
          <Tab value="compare" label={t('evalLab.tab.compare')} />
          <Tab value="legacy" label={t('evalLab.tab.legacy')} />
        </Tabs>

        {tab === 'runs' && (
          <EvalRunsPanel
            meta={meta.data}
            onOpenCase={setSelectedCase}
            initialLaunchPack={initialLaunchPack}
            onLaunchConsumed={consumeLaunch}
          />
        )}
        {tab === 'hub' && <BenchmarkHubPanel meta={meta.data} onRun={runDataset} />}
        {tab === 'compare' && <EvalAbComparePanel meta={meta.data} />}
        {tab === 'legacy' && (
          <Stack spacing={3}>
            <EvaluationBatchesPanel />
            <Divider />
            <DatasetManager />
          </Stack>
        )}
      </Box>
      <EvalCaseDetailDrawer
        open={Boolean(selectedCase)}
        item={selectedCase}
        categoryLabel={categoryLabel}
        onClose={() => setSelectedCase(null)}
        onOpenRun={(runId: string) => navigate(`/runs/${runId}`)}
      />
    </Box>
  );
}

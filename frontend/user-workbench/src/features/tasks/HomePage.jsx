import { Box, Collapse } from '@mui/material';
import { useState } from 'react';
import { useTasks } from '../../hooks/useTasks';
import { usePageChrome } from '../../layout/pageChrome';
import TaskComposer from './TaskComposer';
import LessonStageCanvas from '../lessons/LessonStageCanvas';
import { useI18n } from '../../i18n/I18nProvider';

/**
 * InsideAgent 2.0 教学首页：
 * - 以居中学习画布（F01 模型接入 / F02 首课预览与启动）为主角；
 * - 历史真实运行与进阶工作台保留在次级入口，不提供 0-Key 离线标本教学入口。
 */
export default function HomePage() {
  const { t } = useI18n();
  const tasks = useTasks();
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const recentRealRuns = (tasks.data ?? [])
    .filter(task => {
      const id = String(task.runId ?? '');
      return !task.archived && !id.startsWith('sample-') && !id.startsWith('sample_');
    })
    .slice(0, 3);

  usePageChrome({
    trail: [{ label: t('nav.workspace') }, { label: t('nav.home') }]
  });

  return (
    <Box sx={{ minHeight: '100%', overflowY: 'auto' }}>
      <LessonStageCanvas
        recentRuns={recentRealRuns}
        advancedWorkbenchOpen={advancedOpen}
        onOpenAdvancedWorkbench={() => setAdvancedOpen(v => !v)}
      />
      <Collapse in={advancedOpen} unmountOnExit>
        <Box sx={{ maxWidth: 820, mx: 'auto', px: { xs: 2, sm: 3 }, pb: 4 }}>
          <TaskComposer />
        </Box>
      </Collapse>
    </Box>
  );
}

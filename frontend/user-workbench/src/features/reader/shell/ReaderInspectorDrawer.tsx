import { Box, Button, Drawer } from '@mui/material';
import type {
  MechanismDefinition,
  ReaderActionDetail,
  ReaderActionSummary,
  ReaderModuleOccurrence,
  ReaderRecordSummary,
  TeachingCard
} from '../../../api/reader';
import { useI18n } from '../../../i18n/I18nProvider';
import ReaderInspectorPane from '../ReaderInspectorPane';

interface ReaderInspectorDrawerProps {
  isWideThreeCol: boolean;
  open: boolean;
  action: ReaderActionSummary | null;
  detail: ReaderActionDetail | null;
  selectedOccurrence: ReaderModuleOccurrence | null;
  mechanismDef: MechanismDefinition | null;
  teachingCard: TeachingCard | null;
  onCloseDrawer: () => void;
  onOpenMechanisms: (topicKey?: string) => void;
  onInspectRecord: (record: ReaderRecordSummary) => void;
}

/** 宽屏右栏 / 窄屏抽屉共用检视容器，保持与教学对照同步。 */
export function ReaderInspectorDrawer({
  isWideThreeCol,
  open,
  action,
  detail,
  selectedOccurrence,
  mechanismDef,
  teachingCard,
  onCloseDrawer,
  onOpenMechanisms,
  onInspectRecord
}: ReaderInspectorDrawerProps) {
  const { t } = useI18n();
  const inspectorNode = (
    <ReaderInspectorPane
      action={action}
      detail={detail}
      selectedOccurrence={selectedOccurrence}
      mechanismDef={mechanismDef}
      teachingCard={teachingCard}
      onOpenMechanisms={onOpenMechanisms}
      onInspectRecord={onInspectRecord}
    />
  );

  return (
    <Drawer
      anchor="right"
      open={!isWideThreeCol && open}
      onClose={onCloseDrawer}
      sx={{ zIndex: theme => theme.zIndex.modal + 10 }}
      slotProps={{
        paper: {
          sx: {
            width: { xs: '90vw', sm: 360 },
            p: 1.5,
            bgcolor: 'var(--wb-canvas)',
            backgroundImage: 'none'
          }
        }
      }}
    >
      <Box data-testid="reader-inspector">
        <Button
          size="small"
          variant="text"
          onClick={onCloseDrawer}
          data-testid="reader-close-drawer-btn"
          sx={{ mb: 1 }}
        >
          {t('common.close')}
        </Button>
        {inspectorNode}
      </Box>
    </Drawer>
  );
}

interface ReaderWideInspectorColumnProps {
  action: ReaderActionSummary | null;
  detail: ReaderActionDetail | null;
  selectedOccurrence: ReaderModuleOccurrence | null;
  mechanismDef: MechanismDefinition | null;
  teachingCard: TeachingCard | null;
  onDismiss: () => void;
  onOpenMechanisms: (topicKey?: string) => void;
  onInspectRecord: (record: ReaderRecordSummary) => void;
}

/** 桌面三栏宽屏下的内联检视列。 */
export function ReaderWideInspectorColumn({
  action,
  detail,
  selectedOccurrence,
  mechanismDef,
  teachingCard,
  onDismiss,
  onOpenMechanisms,
  onInspectRecord
}: ReaderWideInspectorColumnProps) {
  const { t } = useI18n();
  return (
    <Box sx={{ minWidth: 0 }}>
      <Button onClick={onDismiss}>{t('common.close')}</Button>
      <ReaderInspectorPane
        action={action}
        detail={detail}
        selectedOccurrence={selectedOccurrence}
        mechanismDef={mechanismDef}
        teachingCard={teachingCard}
        onOpenMechanisms={onOpenMechanisms}
        onInspectRecord={onInspectRecord}
      />
    </Box>
  );
}

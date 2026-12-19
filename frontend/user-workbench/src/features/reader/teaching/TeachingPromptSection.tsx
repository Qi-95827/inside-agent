import { Box, Button, ButtonBase, Stack, TextField, Typography } from '@mui/material';
import { ArrowLeft, CheckCircle2, CircleDashed, RotateCcw } from 'lucide-react';
import type { TeachingCard, TeachingFeedback, TeachingPrompt } from '../../../api/reader';
import { useI18n } from '../../../i18n/I18nProvider';
import { KeyedText } from './KeyedText';

interface TeachingFeedbackBoxProps {
  feedback: TeachingFeedback;
  assisted: boolean;
  onRetry: () => void;
  onClose: () => void;
}

/** 作答/揭示后的结构化反馈面板。 */
export function TeachingFeedbackBox({
  feedback,
  assisted,
  onRetry,
  onClose
}: TeachingFeedbackBoxProps) {
  const { t } = useI18n();
  return (
    <Box
      role="status"
      aria-live="polite"
      data-testid="teaching-feedback"
      sx={{
        border: '1px solid',
        borderColor: feedback.verdict === 'INCORRECT' ? 'warning.main' : 'primary.main',
        borderRadius: '16px',
        p: 2,
        display: 'flex',
        flexDirection: 'column',
        gap: 1.25,
        bgcolor: 'var(--wb-surface)'
      }}
    >
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        {feedback.verdict === 'INCORRECT' ? <CircleDashed size={18} /> : <CheckCircle2 size={18} />}
        <Typography component="strong" sx={{ fontWeight: 650 }}>
          {t(`teaching.ui.verdict.${feedback.verdict}`)}
        </Typography>
        {assisted && (
          <Typography variant="caption" color="text.secondary">
            {t('teaching.ui.assistedRetry')}
          </Typography>
        )}
      </Stack>
      <Stack spacing={0.75} component="ul" sx={{ m: 0, pl: 2.5 }}>
        {feedback.explanation.map((line, index) => (
          <Typography component="li" variant="body2" key={`${line.key}:${index}`}>
            <KeyedText keyed={line} />
          </Typography>
        ))}
      </Stack>
      <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1 }}>
        {feedback.verdict === 'INCORRECT' ? (
          <Button
            variant="contained"
            onClick={onRetry}
            startIcon={<RotateCcw size={15} />}
            data-testid="teaching-retry"
            sx={{ minHeight: 44, borderRadius: '10px' }}
          >
            {t('teaching.ui.retry')}
          </Button>
        ) : null}
        <Button
          variant="outlined"
          onClick={onClose}
          startIcon={<ArrowLeft size={15} />}
          data-testid="teaching-return"
          sx={{ minHeight: 44, borderRadius: '10px' }}
        >
          {t('teaching.ui.returnReading')}
        </Button>
      </Stack>
    </Box>
  );
}

interface TeachingPromptSectionProps {
  card: TeachingCard;
  prompt: TeachingPrompt;
  selectedChoiceId: string;
  countInput: string;
  disabledForAnswer: boolean;
  requirementMissing: boolean;
  onSelectChoice: (choiceId: string) => void;
  onChangeCount: (value: string) => void;
  onSubmit: (op: 'ANSWER' | 'REVEAL') => void;
}

/** 独立封装的选择题/计数输入、提交与主动揭示交互区。 */
export function TeachingPromptSection({
  card,
  prompt,
  selectedChoiceId,
  countInput,
  disabledForAnswer,
  requirementMissing,
  onSelectChoice,
  onChangeCount,
  onSubmit
}: TeachingPromptSectionProps) {
  const { t } = useI18n();
  return (
    <Box
      component="form"
      onSubmit={event => {
        event.preventDefault();
        onSubmit('ANSWER');
      }}
      data-testid="teaching-prompt"
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 1.4,
        p: { xs: 1.5, sm: 2 },
        borderRadius: '16px',
        bgcolor: 'var(--wb-surface-subtle)',
        border: '1px solid',
        borderColor: 'divider'
      }}
    >
      <Typography component="h5" sx={{ m: 0, fontSize: 17, fontWeight: 650 }}>
        <KeyedText keyed={prompt.question} />
      </Typography>
      {prompt.intent === 'COMPARE' ? (
        <TextField
          id={`teaching-count-${prompt.id}`}
          label={t('teaching.ui.countLabel')}
          value={countInput}
          onChange={event => onChangeCount(event.target.value)}
          error={countInput.length > 0 && !/^[0-9]{1,9}$/.test(countInput)}
          slotProps={{
            htmlInput: {
              inputMode: 'numeric',
              pattern: '[0-9]{1,9}',
              maxLength: 9,
              'aria-label': t('teaching.ui.countLabel')
            }
          }}
          helperText={t('teaching.ui.countHint')}
          disabled={disabledForAnswer}
          sx={{ maxWidth: 320 }}
        />
      ) : (
        <Box
          role="group"
          aria-label={t('teaching.ui.choicesLabel')}
          sx={{
            display: 'grid',
            gridTemplateColumns: {
              xs: 'minmax(0, 1fr)',
              sm: prompt.choices.length === 2 ? 'repeat(2, minmax(0, 1fr))' : 'minmax(0, 1fr)'
            },
            gap: 1.25
          }}
        >
          {prompt.choices.map(choice => {
            const active = selectedChoiceId === choice.id;
            const choiceRoles = choice.materialIds
              .map(id => card.materials.find(material => material.id === id)?.role)
              .filter(Boolean) as string[];
            return (
              <ButtonBase
                key={choice.id}
                onClick={() => onSelectChoice(choice.id)}
                disabled={disabledForAnswer}
                aria-pressed={active}
                data-testid="teaching-choice"
                data-choice-id={choice.id}
                sx={{
                  display: 'flex',
                  textAlign: 'left',
                  alignItems: 'flex-start',
                  justifyContent: 'flex-start',
                  gap: 1.25,
                  width: '100%',
                  minHeight: 48,
                  p: 1.5,
                  borderRadius: '12px',
                  border: '1.5px solid',
                  borderColor: active ? 'primary.main' : 'divider',
                  bgcolor: active ? 'action.selected' : 'background.paper',
                  opacity: disabledForAnswer ? 0.7 : 1,
                  '&:focus-visible': {
                    outline: '2px solid',
                    outlineColor: 'primary.main',
                    outlineOffset: 2
                  }
                }}
              >
                <Box
                  component="span"
                  aria-hidden
                  sx={{
                    flex: '0 0 auto',
                    width: 16,
                    height: 16,
                    mt: 0.45,
                    borderRadius: '50%',
                    border: '1.5px solid',
                    borderColor: active ? 'primary.main' : 'text.secondary',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}
                >
                  {active && (
                    <Box
                      component="span"
                      sx={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        bgcolor: 'primary.main'
                      }}
                    />
                  )}
                </Box>
                <Box
                  component="span"
                  sx={{ display: 'flex', flexDirection: 'column', gap: 0.4, minWidth: 0 }}
                >
                  <Typography component="span" variant="body2" sx={{ fontWeight: 600 }}>
                    <KeyedText keyed={choice.label} />
                  </Typography>
                  {choiceRoles.length > 0 && (
                    <Typography component="span" variant="caption" color="text.secondary">
                      {t('teaching.ui.choiceMaterials', { roles: choiceRoles.join(' · ') })}
                    </Typography>
                  )}
                </Box>
              </ButtonBase>
            );
          })}
        </Box>
      )}
      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', gap: 1 }}>
        <Button
          type="submit"
          variant="contained"
          disabled={disabledForAnswer || requirementMissing}
          data-testid="teaching-submit"
          sx={{ minHeight: 44, borderRadius: '10px' }}
        >
          {t('teaching.ui.submit')}
        </Button>
        <Button
          type="button"
          variant="outlined"
          onClick={() => onSubmit('REVEAL')}
          disabled={disabledForAnswer}
          data-testid="teaching-reveal"
          sx={{ minHeight: 44, borderRadius: '10px' }}
        >
          {t('teaching.ui.reveal')}
        </Button>
      </Stack>
    </Box>
  );
}

import { TextField, TextArea } from '@setsuna-desktop/renderer-ui';
import type {
  RuntimeStructuredInputField as RuntimeStructuredInputFieldSchema,
  RuntimeStructuredInputOption,
  RuntimeStructuredInputValue,
  RuntimeUserInputValue,
} from '@setsuna-desktop/contracts';
import { useId } from 'react';
import { useI18n } from '../../../shared/i18n/I18nProvider.js';
import { Checkbox, SelectField } from '../../../shared/ui/primitives.js';

type StructuredInputProps = {
  field: RuntimeStructuredInputFieldSchema;
  name: string;
  onChange(value: RuntimeStructuredInputValue): void;
  required: boolean;
  value: RuntimeStructuredInputValue | undefined;
};

export function structuredInputChoices(field: RuntimeStructuredInputFieldSchema): RuntimeStructuredInputOption[] | undefined {
  if (field.type === 'array') return field.items?.anyOf ?? field.items?.enum?.map((item) => ({ const: item, title: item }));
  return field.oneOf ?? field.enum?.map((item, index) => ({ const: item, title: field.enumNames?.[index] ?? item }));
}

export function RuntimeStructuredInputField(props: StructuredInputProps) {
  const { field, name, onChange, required, value } = props;
  const { t } = useI18n();
  const fieldId = useId();
  const labelId = `${fieldId}-label`;
  const label = field.title || name;
  const choices = structuredInputChoices(field);
  const selectedDescriptions = choices
    ?.filter((choice) => value === choice.const)
    .map((choice) => choice.description)
    .filter((description): description is string => Boolean(description));

  return (
    <div className={`chat-tool-run__elicitation-field${field.type === 'boolean' ? ' chat-tool-run__elicitation-field--boolean' : ''}`}>
      <label id={labelId} htmlFor={field.type === 'array' ? undefined : fieldId}>{label}{required ? <em>{t('toolRun.input.required')}</em> : null}</label>
      {field.description ? <small>{field.description}</small> : null}
      {field.type === 'boolean' ? (
        <Checkbox
          aria-labelledby={labelId}
          checked={value === true}
          id={fieldId}
          name={name}
          onChange={onChange}
        />
      ) : field.type === 'string' && choices?.length ? (
        <SelectField
          aria-labelledby={labelId}
          id={fieldId}
          name={name}
          required={required}
          value={typeof value === 'string' ? value : ''}
          onValueChange={onChange}
        >
          <option value="" disabled={required}>{t(required ? 'toolRun.input.choose' : 'toolRun.input.notSelected')}</option>
          {choices.map((choice) => <option key={choice.const} value={choice.const}>{choice.title}</option>)}
        </SelectField>
      ) : (
        <RuntimeStructuredInputControl {...props} fieldId={fieldId} labelId={labelId} choices={choices} />
      )}
      {selectedDescriptions?.length ? <small>{selectedDescriptions.join(t('toolRun.input.descriptionJoiner'))}</small> : null}
    </div>
  );
}

/** MCP 表单和逐题卡片共用原生输入约束、数值转换和多选上限。 */
export function RuntimeStructuredInputControl({
  field, name, onChange, required, value, fieldId, labelId, disabled, choices = [],
}: StructuredInputProps & { fieldId: string; labelId: string; disabled?: boolean; choices?: RuntimeStructuredInputOption[] }) {
  const input = { id: fieldId, name, required, disabled, 'aria-labelledby': labelId };
  if (field.type === 'number' || field.type === 'integer') {
    return <TextField {...input} type="number" min={field.minimum} max={field.maximum}
      step={field.type === 'integer' ? 1 : 'any'} value={typeof value === 'number' ? value : ''}
      onChange={(event) => onChange(event.currentTarget.value === '' ? '' : Number(event.currentTarget.value))} />;
  }
  if (field.type === 'array') {
    const selected = Array.isArray(value) ? value : [];
    const atLimit = field.maxItems !== undefined && selected.length >= field.maxItems;
    return (
      <div aria-labelledby={labelId} className="chat-tool-run__elicitation-multi-select" role="group">
        {choices.map((choice, index) => {
          const checked = selected.includes(choice.const);
          return (
            <Checkbox
              checked={checked}
              className="chat-tool-run__elicitation-multi-select-option"
              disabled={disabled || (!checked && atLimit)}
              id={`${fieldId}-${index}`}
              key={choice.const}
              name={name}
              required={required && selected.length === 0 && index === 0}
              value={choice.const}
              onChange={(nextChecked) => onChange(nextChecked
                ? [...selected, choice.const]
                : selected.filter((item) => item !== choice.const))}
            >
              <span className="chat-tool-run__elicitation-multi-select-copy">
                <span>{choice.title}</span>
                {choice.description ? <small>{choice.description}</small> : null}
              </span>
            </Checkbox>
          );
        })}
      </div>
    );
  }
  const text = {
    ...input, minLength: field.minLength, maxLength: field.maxLength, placeholder: field.placeholder,
    value: typeof value === 'string' ? value : '',
  };
  return field.multiline
    ? <TextArea {...text} onChange={(event) => onChange(event.currentTarget.value)} />
    : <TextField {...text} type={inputType(field.format)} onChange={(event) => onChange(event.currentTarget.value)} />;
}

export function structuredInputDefaults(
  fields: Record<string, RuntimeStructuredInputFieldSchema>,
): Record<string, RuntimeStructuredInputValue> {
  return Object.fromEntries(Object.entries(fields).flatMap(([name, field]) =>
    field.default !== undefined
      ? [[name, field.default] as const]
      : field.type === 'boolean'
        ? [[name, false] as const]
        : [],
  ));
}

export function compactStructuredInputValues<T extends RuntimeUserInputValue>(
  values: Record<string, T>,
): Record<string, T> {
  return Object.fromEntries(Object.entries(values).filter(([, value]) =>
    value !== '' && (!Array.isArray(value) || value.length > 0),
  ));
}

function inputType(format: RuntimeStructuredInputFieldSchema['format']): 'date' | 'datetime-local' | 'email' | 'text' | 'url' {
  if (format === 'email') return 'email';
  if (format === 'uri') return 'url';
  if (format === 'date') return 'date';
  if (format === 'date-time') return 'datetime-local';
  return 'text';
}

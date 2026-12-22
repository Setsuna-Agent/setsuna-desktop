import {
  REQUEST_USER_INPUT_TOOL_NAME,
  type AnswerRuntimeApprovalInput,
  type RuntimeApprovalRequest,
  type RuntimeStructuredInputField,
  type RuntimeStructuredInputSchema,
  type RuntimeStructuredInputValue,
  type RuntimeUserInputResponse,
  type RuntimeUserInputValue,
} from '@setsuna-desktop/contracts';
import type { ToolExecutionResult } from '../ports/tool-host.js';

export function validateElicitationAnswer(approval: RuntimeApprovalRequest, input: AnswerRuntimeApprovalInput): void {
  if (!approval.elicitation) {
    if (input.elicitationResponse) throw new Error('Elicitation response is not valid for this approval.');
    return;
  }
  const response = input.elicitationResponse;
  if (!response) throw new Error('Elicitation response is required.');
  const expectedAction = input.decision === 'approve'
    ? 'accept'
    : input.decision === 'reject'
      ? 'decline'
      : input.decision === 'cancel'
        ? 'cancel'
        : null;
  if (!expectedAction || response.action !== expectedAction) {
    throw new Error('Elicitation action does not match the approval decision.');
  }
  if (response.action !== 'accept') {
    if (response.content && Object.keys(response.content).length) {
      throw new Error('Declined or cancelled elicitations cannot include form content.');
    }
    return;
  }
  if (approval.elicitation.mode === 'url') {
    if (response.content && Object.keys(response.content).length) {
      throw new Error('URL elicitations cannot include form content.');
    }
    return;
  }
  validateStructuredInputContent(approval.elicitation.requestedSchema, response.content ?? {}, {
    label: 'Elicitation', enforceRequired: true,
  });
}

export function validateUserInputAnswer(
  { toolName, userInput }: Pick<RuntimeApprovalRequest, 'toolName' | 'userInput'>,
  input: AnswerRuntimeApprovalInput,
): void {
  if (!userInput) {
    if (input.userInputResponse) throw new Error('User input response is not valid for this approval.');
    return;
  }
  const response = input.userInputResponse;
  if (!response) throw new Error('User input response is required.');
  if (!userInputActionMatchesDecision(input.decision, response.action)) {
    throw new Error('User input action does not match the approval decision.');
  }
  if (response.action === 'decline' || response.action === 'cancel') {
    if (response.values && Object.keys(response.values).length) {
      throw new Error('Declined or cancelled user input cannot include values.');
    }
    return;
  }
  validateStructuredInputContent(userInput.requestedSchema, response.values ?? {}, {
    label: 'User input',
    enforceRequired: response.action === 'submit',
    allowOther: toolName === REQUEST_USER_INPUT_TOOL_NAME && response.action === 'submit',
  });
}

function userInputActionMatchesDecision(
  decision: AnswerRuntimeApprovalInput['decision'],
  action: RuntimeUserInputResponse['action'],
): boolean {
  if (decision === 'approve') return action === 'submit' || action === 'timeout';
  if (decision === 'reject') return action === 'decline';
  if (decision === 'cancel') return action === 'cancel';
  return false;
}

function validateStructuredInputContent(
  schema: RuntimeStructuredInputSchema,
  content: Record<string, RuntimeUserInputValue>,
  { label, enforceRequired, allowOther }: { label: string; enforceRequired: boolean; allowOther?: boolean },
): void {
  if (enforceRequired) {
    for (const name of schema.required ?? []) {
      if (content[name] === undefined || content[name] === '') {
        throw new Error(`${label} field '${name}' is required.`);
      }
    }
  }
  for (const [name, value] of Object.entries(content)) {
    const field = schema.properties[name];
    if (!field) throw new Error(`Unknown ${label.toLowerCase()} field '${name}'.`);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      validateStructuredInputField(name, field, value, label);
      continue;
    }
    // 插件、MCP 和超时默认值仍必须满足原枚举。自填文本与预设选项 ID 分开校验。
    if (!allowOther || typeof value.other !== 'string' || !value.other.trim()) {
      throw new Error(`${label} field '${name}' has an invalid custom answer.`);
    }
    if (field.type === 'string' && (field.oneOf?.length || field.enum?.length) && Object.keys(value).length === 1) continue;
    if (field.type !== 'array' || !Array.isArray(value.selected) || Object.keys(value).length !== 2) {
      throw new Error(`${label} field '${name}' has an invalid custom answer.`);
    }
    validateStructuredInputField(name, field, value.selected, label, 1);
  }
}

function validateStructuredInputField(
  name: string,
  field: RuntimeStructuredInputField,
  value: RuntimeStructuredInputValue,
  label: string,
  otherCount = 0,
): void {
  if (field.type === 'boolean') {
    if (typeof value !== 'boolean') throw fieldTypeError(label, name, 'a boolean');
    return;
  }
  if (field.type === 'number' || field.type === 'integer') {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw fieldTypeError(label, name, 'a finite number');
    if (field.type === 'integer' && !Number.isInteger(value)) throw fieldTypeError(label, name, 'an integer');
    if (field.minimum !== undefined && value < field.minimum) throw new Error(`${label} field '${name}' is below its minimum.`);
    if (field.maximum !== undefined && value > field.maximum) throw new Error(`${label} field '${name}' is above its maximum.`);
    return;
  }
  if (field.type === 'array') {
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) throw fieldTypeError(label, name, 'a string array');
    const count = value.length + otherCount;
    if (field.minItems !== undefined && count < field.minItems) throw new Error(`${label} field '${name}' has too few selections.`);
    if (field.maxItems !== undefined && count > field.maxItems) throw new Error(`${label} field '${name}' has too many selections.`);
    const allowed = new Set(field.items?.enum ?? field.items?.anyOf?.map((item) => item.const) ?? []);
    if (allowed.size && value.some((item) => !allowed.has(item))) throw new Error(`${label} field '${name}' contains an invalid selection.`);
    return;
  }
  if (typeof value !== 'string') throw fieldTypeError(label, name, 'a string');
  if (field.minLength !== undefined && value.length < field.minLength) throw new Error(`${label} field '${name}' is too short.`);
  if (field.maxLength !== undefined && value.length > field.maxLength) throw new Error(`${label} field '${name}' is too long.`);
  const allowed = new Set(field.enum ?? field.oneOf?.map((item) => item.const) ?? []);
  if (allowed.size && !allowed.has(value)) throw new Error(`${label} field '${name}' contains an invalid selection.`);
  if (field.format === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(value)) throw new Error(`${label} field '${name}' must be an email address.`);
  if (field.format === 'uri') {
    try {
      new URL(value);
    } catch {
      throw new Error(`${label} field '${name}' must be a valid URI.`);
    }
  }
  if (field.format === 'date' && !/^\d{4}-\d{2}-\d{2}$/u.test(value)) throw new Error(`${label} field '${name}' must be a date.`);
  if (field.format === 'date-time' && !Number.isFinite(Date.parse(value))) throw new Error(`${label} field '${name}' must be a date-time.`);
}

function fieldTypeError(label: string, name: string, expected: string): Error {
  return new Error(`${label} field '${name}' must be ${expected}.`);
}

export function userInputResult(response: RuntimeUserInputResponse | undefined): ToolExecutionResult {
  if (!response) throw new Error('User input response is missing.');
  const values = response.values ?? {};
  if (response.action === 'submit') {
    return {
      content: `User submitted structured input:\n${JSON.stringify(values, null, 2)}`,
      preview: '用户已提交输入',
      data: { action: response.action, values },
    };
  }
  if (response.action === 'timeout') {
    return {
      content: Object.keys(values).length
        ? `User input timed out. Continue with these explicit defaults:\n${JSON.stringify(values, null, 2)}`
        : 'User input timed out without an answer or explicit defaults. Continue with best judgment.',
      preview: '用户输入已超时',
      data: { action: response.action, values },
    };
  }
  return {
    content: response.action === 'decline' ? 'User declined to provide this input.' : 'User input was cancelled.',
    preview: response.action === 'decline' ? '用户跳过了输入' : '用户输入已取消',
    data: { action: response.action },
  };
}

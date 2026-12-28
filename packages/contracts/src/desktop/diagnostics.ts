/** Metadata-only diagnostics; process and Feature owners choose which events to report. */
export type DiagnosticFields = Readonly<Record<string, string | number | boolean | null>>;
export type DiagnosticReporter = (event: string, fields: DiagnosticFields) => void;

const errorNames = new Set([
  'Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'URIError', 'EvalError', 'AggregateError', 'DOMException',
  'AbortError', 'TimeoutError', 'RuntimeClientError', 'RuntimeHttpError', 'RuntimeUseCaseError', 'FeatureOperationFailure', 'ToolExecutionError',
]);

export function diagnosticErrorName(name: unknown): string {
  return typeof name === 'string' && errorNames.has(name) ? name : 'UnknownError';
}

/** Keep script locations without machine-specific directories or URL parameters. */
export function diagnosticCallSites(value: unknown, components = false): string | null {
  if (typeof value !== 'string') return null;
  // Nested overlay triggers can put the owning chat component beyond frame 30.
  const maxSites = components ? 48 : 12;
  const sites: string[] = [];
  for (const line of value.slice(0, 16_384).split('\n', 64)) {
    const frame = /^\s*at (?:(?:async|new) )?(?:([\w$.]{1,80}) \()?(?:[^?#]*[/\\])?([\w$.-]{1,100}\.[cm]?[jt]sx?)(?:\?[^\s)]*)?:(\d{1,8}):(\d{1,9})\)?$/u.exec(line);
    if (frame) {
      const [, name, file, row, column] = frame;
      const location = `${file}:${row}:${column}`;
      sites.push(name ? `at ${name} (${location})` : `at ${location}`);
    } else if (components && /^\s*at [A-Z_$][\w$]{0,79}$/u.test(line)) {
      // React can supply just the component name when it cannot locate its source.
      sites.push(line.trim());
    }
    if (sites.length === maxSites) break;
  }
  return sites.join('\n') || null;
}

/** Only known system/domain codes are safe to copy from third-party exceptions. */
const errorCodes = new Set([
  'EACCES', 'EPERM', 'ENOENT', 'EEXIST', 'ENOSPC', 'EROFS', 'EIO', 'EBUSY', 'EMFILE', 'ENOMEM', 'EPIPE',
  'ENOTDIR', 'EISDIR', 'ENOTEMPTY', 'ENAMETOOLONG', 'ELOOP', 'ENFILE', 'EXDEV', 'EINVAL', 'ENOTSUP',
  'EADDRINUSE', 'EADDRNOTAVAIL', 'ENETUNREACH', 'EHOSTUNREACH', 'ECONNREFUSED', 'ECONNRESET', 'ECONNABORTED',
  'EAI_AGAIN', 'ENOTFOUND', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET', 'CERT_HAS_EXPIRED', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_MODULE_NOT_FOUND', 'MODULE_NOT_FOUND', 'ERR_DLOPEN_FAILED', 'ERR_SQLITE_ERROR', 'SQLITE_BUSY', 'SQLITE_CORRUPT',
  'SQLITE_FULL', 'SQLITE_READONLY', 'SQLITE_IOERR', 'SQLITE_CONSTRAINT', 'SQLITE_CANTOPEN',
  'conflict', 'invalid_input', 'invalid_request', 'mcp_server_not_found', 'thread_not_found',
]);

export function diagnosticErrorCode(code: unknown): string | number | null {
  if (typeof code === 'number' && Number.isSafeInteger(code)) return code;
  return typeof code === 'string' && errorCodes.has(code) ? code : null;
}

/** An exception message can span lines and even contain what look like stack frames. */
export function diagnosticErrorFields(error: unknown) {
  const fallback = { errorName: 'UnknownError', errorCode: null, errorStack: null };
  try {
    if (!(error instanceof Error)) return fallback;
    const prefix = error.message ? `${error.name}: ${error.message}` : error.name;
    const stack = error.stack;
    let cause: unknown = error;
    let errorCode = null;
    for (let depth = 0; depth < 5 && cause && typeof cause === 'object'; depth++) {
      errorCode = diagnosticErrorCode('code' in cause ? cause.code : null);
      if (errorCode !== null) break;
      cause = 'cause' in cause ? cause.cause : null;
    }
    return {
      errorName: diagnosticErrorName(error.name),
      errorCode,
      errorStack: prefix && stack?.startsWith(prefix) ? diagnosticCallSites(stack.slice(prefix.length)) : null,
    };
  } catch {
    // Error properties and stack formatters may themselves throw.
    return fallback;
  }
}

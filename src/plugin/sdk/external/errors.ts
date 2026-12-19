import type {ExternalErrorCode, ExternalErrorInfo} from './types';

export class ExternalRuntimeError extends Error {
  code: ExternalErrorCode;
  details?: Record<string, any>;

  constructor(code: ExternalErrorCode, message: string, details?: Record<string, any>) {
    super(message);
    this.name = 'ExternalRuntimeError';
    this.code = code;
    this.details = details;
  }

  toInfo(): ExternalErrorInfo {
    return {
      code: this.code,
      message: this.message,
      name: this.name,
      ...(this.details ? {details: this.details} : {})
    };
  }
}

export function toExternalErrorInfo(error: unknown, fallbackCode: ExternalErrorCode = 'E_PLUGIN_ERROR'): ExternalErrorInfo {
  if(error instanceof ExternalRuntimeError) return error.toInfo();
  if(error && typeof error === 'object') {
    const raw = error as any;
    return {
      code: typeof raw.code === 'string' && raw.code ? raw.code : fallbackCode,
      message: typeof raw.message === 'string' ? raw.message : String(error),
      name: typeof raw.name === 'string' ? raw.name : undefined,
      ...(raw.details && typeof raw.details === 'object' ? {details: raw.details} : {})
    };
  }
  return {code: fallbackCode, message: String(error)};
}

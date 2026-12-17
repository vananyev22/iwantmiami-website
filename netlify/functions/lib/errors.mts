export class InputError extends Error {
  readonly status = 400;
  readonly code = "invalid";

  constructor(message: string) {
    super(message);
    this.name = "InputError";
  }
}

export class ConfigError extends Error {
  readonly status = 503;
  readonly code = "not_configured";

  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export class GuestyError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 502, code = "upstream") {
    super(message);
    this.name = "GuestyError";
    this.status = status;
    this.code = code;
  }
}

export function isHttpError(error: unknown): error is InputError | ConfigError | GuestyError {
  return error instanceof InputError || error instanceof ConfigError || error instanceof GuestyError;
}

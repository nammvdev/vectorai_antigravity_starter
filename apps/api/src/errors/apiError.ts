export class ApiError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details: string[] | null;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details: string[] | null = null
  ) {
    super(message);
    this.name = "ApiError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

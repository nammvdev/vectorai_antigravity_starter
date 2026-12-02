export type ServiceStatus = "ok" | "degraded" | "unavailable";

export interface ServiceHealthResponse {
  status: ServiceStatus;
  service: "api" | "processor" | "web";
  version: string;
  milestone: "mvp-0";
  timestamp: string;
  uptime_seconds?: number;
  details?: Record<string, string | number | boolean>;
}

export interface ProcessorBridgeHealthResponse {
  status: ServiceStatus;
  api: ServiceHealthResponse;
  processor: ServiceHealthResponse | null;
  error?: string;
}

export interface IRContractInfoResponse {
  schema_version: "1.0";
  coordinate_system: "cartesian_y_up";
  supported_entity_types: readonly string[];
  supported_dimension_types: readonly string[];
  review_statuses: readonly string[];
}

export type IdParams = { id: string };
export type TokenParams = { token: string };
export type ConnectionParams = { connection: string };
export type ConnectionTableParams = { connection: string; table: string };
export type DashboardVersionParams = { id: string; versionId: string };
export type DashboardVariableParams = { id: string; name: string };

export interface ParamsProps<P> {
  params: Promise<P>;
}

export interface SearchParamsProps<P> {
  searchParams: Promise<P>;
}

export interface CreatedResponse {
  id: string;
}

export interface RowCountResponse {
  rowCount: number;
}

export interface PagedRows<T> {
  rows: T[];
  total: number;
}

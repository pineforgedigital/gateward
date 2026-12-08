export interface ExpectedSchema {
  tables: Map<string, Set<string>>;
  indexes: Set<string>;
  foreignKeys: Set<string>;
  governanceEventTypes: Set<string>;
  webauthnKinds: Set<string>;
  sentinelRuleKeys: Set<string>;
}

export function parseExpectedSchema(schemaSql: string): ExpectedSchema;

export function verifyDatabaseSchema(): Promise<{
  ok: boolean;
  issues: string[];
}>;

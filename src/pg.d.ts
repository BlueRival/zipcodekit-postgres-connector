// The part of the driver that this connector uses. The driver has no types of its own.

declare module 'pg' {
  export interface Result {
    readonly rows: readonly object[];
  }

  export class Pool {
    constructor(config: { readonly connectionString: string });
    query(
      text: string,
      values?: readonly (string | number | readonly string[])[],
    ): Promise<Result>;
    on(event: 'error', listener: (error: Error) => void): this;
    end(): Promise<void>;
  }

  export class Client {
    constructor(config: { readonly connectionString: string });
    connect(): Promise<void>;
    query(text: string, values?: readonly (string | number)[]): Promise<Result>;
    on(event: 'error', listener: (error: Error) => void): this;
    end(): Promise<void>;
  }
}

import {V3Error, TierTerms, TierPolicy} from './types.js';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address} from '@stellar/stellar-sdk';

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export interface Client {
  admin(options?: MethodOptions): Promise<AssembledTransaction<Result<string, V3Error>>>;
  /**
   * Publishes the next version of a tier policy and makes it active. Historical versions are
   * never overwritten. Publishing terms equal to the active version is a no-op, so `ctg wire`
   * can repeat it.
   */
  publish(args: { market: string | Address; tier_id: number; terms: TierTerms }, options?: MethodOptions): Promise<AssembledTransaction<Result<TierPolicy, V3Error>>>;
  /**
   * Switches the active version back or forth among published ones.
   */
  activate(args: { market: string | Address; tier_id: number; version: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<TierPolicy, V3Error>>>;
  extend_ttl(options?: MethodOptions): Promise<AssembledTransaction<void>>;
  get_active(args: { market: string | Address; tier_id: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<TierPolicy, V3Error>>>;
  get_policy(args: { market: string | Address; tier_id: number; version: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<TierPolicy, V3Error>>>;
  extend_policy_ttl(args: { market: string | Address; tier_id: number; version: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, V3Error>>>;
}

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["AAAAAAAAAAAAAAAFYWRtaW4AAAAAAAAAAAAAAQAAA+kAAAATAAAH0AAAAAdWM0Vycm9yAA==", "AAAAAAAAAMFQdWJsaXNoZXMgdGhlIG5leHQgdmVyc2lvbiBvZiBhIHRpZXIgcG9saWN5IGFuZCBtYWtlcyBpdCBhY3RpdmUuIEhpc3RvcmljYWwgdmVyc2lvbnMgYXJlCm5ldmVyIG92ZXJ3cml0dGVuLiBQdWJsaXNoaW5nIHRlcm1zIGVxdWFsIHRvIHRoZSBhY3RpdmUgdmVyc2lvbiBpcyBhIG5vLW9wLCBzbyBgY3RnIHdpcmVgCmNhbiByZXBlYXQgaXQuAAAAAAAAB3B1Ymxpc2gAAAAAAwAAAAAAAAAGbWFya2V0AAAAAAATAAAAAAAAAAd0aWVyX2lkAAAAAAQAAAAAAAAABXRlcm1zAAAAAAAH0AAAAAlUaWVyVGVybXMAAAAAAAABAAAD6QAAB9AAAAAKVGllclBvbGljeQAAAAAH0AAAAAdWM0Vycm9yAA==", "AAAAAAAAAD9Td2l0Y2hlcyB0aGUgYWN0aXZlIHZlcnNpb24gYmFjayBvciBmb3J0aCBhbW9uZyBwdWJsaXNoZWQgb25lcy4AAAAACGFjdGl2YXRlAAAAAwAAAAAAAAAGbWFya2V0AAAAAAATAAAAAAAAAAd0aWVyX2lkAAAAAAQAAAAAAAAAB3ZlcnNpb24AAAAABAAAAAEAAAPpAAAH0AAAAApUaWVyUG9saWN5AAAAAAfQAAAAB1YzRXJyb3IA", "AAAAAAAAAAAAAAAKZXh0ZW5kX3R0bAAAAAAAAAAAAAA=", "AAAAAAAAAAAAAAAKZ2V0X2FjdGl2ZQAAAAAAAgAAAAAAAAAGbWFya2V0AAAAAAATAAAAAAAAAAd0aWVyX2lkAAAAAAQAAAABAAAD6QAAB9AAAAAKVGllclBvbGljeQAAAAAH0AAAAAdWM0Vycm9yAA==", "AAAAAAAAAAAAAAAKZ2V0X3BvbGljeQAAAAAAAwAAAAAAAAAGbWFya2V0AAAAAAATAAAAAAAAAAd0aWVyX2lkAAAAAAQAAAAAAAAAB3ZlcnNpb24AAAAABAAAAAEAAAPpAAAH0AAAAApUaWVyUG9saWN5AAAAAAfQAAAAB1YzRXJyb3IA", "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAEAAAAAAAAABWFkbWluAAAAAAAAEwAAAAA=", "AAAAAAAAAAAAAAARZXh0ZW5kX3BvbGljeV90dGwAAAAAAAADAAAAAAAAAAZtYXJrZXQAAAAAABMAAAAAAAAAB3RpZXJfaWQAAAAABAAAAAAAAAAHdmVyc2lvbgAAAAAEAAAAAQAAA+kAAAACAAAH0AAAAAdWM0Vycm9yAA==", "AAAABAAAAINTdGFibGUgVjMgZXJyb3IgY29kZXMsIG51bWJlcmVkIGZyb20gNDAgc28gdGhleSBuZXZlciBjb2xsaWRlIHdpdGggYFpla0NhcEVycm9yYCAoMS4uPTIzKSBvciB0aGUKWExNIHNsaWNlIGBNYXJrZXRFcnJvcmAgKDMwLi49MzIpLgAAAAAAAAAAB1YzRXJyb3IAAAAAKAAAAAAAAAAMVW5hdXRob3JpemVkAAAAKAAAAAAAAAAOTm90SW5pdGlhbGl6ZWQAAAAAACkAAAAAAAAAEkFscmVhZHlJbml0aWFsaXplZAAAAAAAKgAAAAAAAAANSW52YWxpZEFtb3VudAAAAAAAACsAAAAAAAAACE92ZXJmbG93AAAALAAAAAAAAAAMSW52YWxpZFByb29mAAAALQAAAAAAAAAPSW52YWxpZEVuY29kaW5nAAAAAC4AAAAAAAAAClN0YWxlRXBvY2gAAAAAAC8AAAAAAAAADEluYWN0aXZlUm9vdAAAADAAAAAAAAAADkluYWN0aXZlUG9saWN5AAAAAAAxAAAAAAAAAAZSZXBsYXkAAAAAADIAAAAAAAAAEUFsbG93YW5jZUV4Y2VlZGVkAAAAAAAAMwAAAAAAAAANVW5rbm93bk1hcmtldAAAAAAAADQAAAAAAAAADUR1cGxpY2F0ZUxvYW4AAAAAAAA1AAAAAAAAAAxJbnZhbGlkU3RhdGUAAAA2AAAAAAAAAAZQYXVzZWQAAAAAADcAAAAAAAAADFVua25vd25Bc3NldAAAADgAAAAAAAAADUFzc2V0RGlzYWJsZWQAAAAAAAA5AAAAAAAAABFPcmFjbGVVbmF2YWlsYWJsZQAAAAAAADoAAAAAAAAAC09yYWNsZVN0YWxlAAAAADsAAAAAAAAACk9yYWNsZVNrZXcAAAAAADwAAAAAAAAADFF1b3RlRXhwaXJlZAAAAD0AAAAAAAAAEFNsaXBwYWdlRXhjZWVkZWQAAAA+AAAAAAAAAAxTdGFsZUhpc3RvcnkAAAA/AAAAAAAAAApUaWVyTG9ja2VkAAAAAABAAAAAAAAAAA9QYXN0RGVsaW5xdWVuY3kAAAAAQQAAAAAAAAAPT3ZlcmR1ZUV4cG9zdXJlAAAAAEIAAAAAAAAAEVVucmVzb2x2ZWREZWZhdWx0AAAAAAAAQwAAAAAAAAAMVG9vTWFueUxvYW5zAAAARAAAAAAAAAARUmlza0JvdW5kRXhjZWVkZWQAAAAAAABFAAAAAAAAABtJbnN1ZmZpY2llbnRTZW5pb3JMaXF1aWRpdHkAAAAARgAAAAAAAAATSW5zdWZmaWNpZW50UmVzZXJ2ZQAAAABHAAAAAAAAAA9Ob3RMaXF1aWRhdGFibGUAAAAASAAAAAAAAAAKQ3VyZVBlcmlvZAAAAAAASQAAAAAAAAASV2l0aGRyYXdhbElsbGlxdWlkAAAAAABKAAAAAAAAAAxJbnZhbGlkVGVybXMAAABLAAAAAAAAAA9XYWxsZXROb3RMaW5rZWQAAAAATAAAAAAAAAAJSW5zb2x2ZW50AAAAAAAATQAAAAAAAAAKWmVyb1NoYXJlcwAAAAAATgAAAAAAAAAHRHVzdEJpZAAAAABP", "AAAAAQAAAERFdmVyeSB0ZXJtIGEgdGllciBwb2xpY3kgZml4ZXMuIEFsbCBvZiB0aGVtIGdvIGludG8gdGhlIHBvbGljeSBoYXNoLgAAAAAAAAAJVGllclRlcm1zAAAAAAAAEwAAAAAAAAAHYXByX2JwcwAAAAAEAAAAAAAAAA5jb2xsYXRlcmFsX2JwcwAAAAAABAAAAAAAAAARZ3VhcmFudGVlX2Fwcl9icHMAAAAAAAAEAAAAKDAgdHVybnMgdGhlIGFiaWxpdHktdG8tcmVwYXkgc2NyZWVuIG9mZi4AAAALaGFpcmN1dF9icHMAAAAABAAAAAAAAAAUaGlzdG9yeV9ydWxlX3ZlcnNpb24AAAAEAAAAAAAAAA9tYWludGVuYW5jZV9icHMAAAAABAAAAAAAAAALbWF4X2R0aV9icHMAAAAABAAAAAAAAAAMbWF4X2R1cmF0aW9uAAAABgAAAAAAAAAMbWF4X2xvYW5fdXNkAAAACwAAAAAAAAASbWF4X3Jpc2tfcmF0aW9fYnBzAAAAAAAEAAAAAAAAAAltaW5fY291bnQAAAAAAAAEAAAAAAAAAAxtaW5fZHVyYXRpb24AAAAGAAAALFVuZGVyd3JpdGluZyBzY3JlZW4sIFVTRCBtaWNyb3Mgd2hlcmUgbW9uZXkuAAAACm1pbl9pbmNvbWUAAAAAAAsAAAAAAAAACm1pbl9saXF1aWQAAAAAAAsAAAAAAAAADm1pbl9uZXRfYXNzZXRzAAAAAAALAAAAAAAAABVtaW5fcmVsYXRpb25zaGlwX2RheXMAAAAAAAAGAAAAWkhpc3RvcnkgbmVlZGVkOiB2b2x1bWUgc3RyaWN0bHkgZ3JlYXRlciB0aGFuIGBtaW5fdm9sdW1lX3VzZGAsIGNvdW50IGF0IGxlYXN0IGBtaW5fY291bnRgLgAAAAAADm1pbl92b2x1bWVfdXNkAAAAAAALAAAAAAAAAA5yZXF1aXJlZF9mbGFncwAAAAAABAAAAAAAAAALcmVzZXJ2ZV9icHMAAAAABA==", "AAAAAQAAAAAAAAAAAAAAClRpZXJQb2xpY3kAAAAAAAYAAAAAAAAABmFjdGl2ZQAAAAAAAQAAAAAAAAAEaGFzaAAAA+4AAAAgAAAAAAAAAAZtYXJrZXQAAAAAABMAAAAAAAAABXRlcm1zAAAAAAAH0AAAAAlUaWVyVGVybXMAAAAAAAAAAAAAB3RpZXJfaWQAAAAABAAAAAAAAAAHdmVyc2lvbgAAAAAE"]),
      options
    );
  }

   static deploy<T = Client>(args: { admin: string | Address }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    admin : this.txFromJson<Result<string, V3Error>>,  publish : this.txFromJson<Result<TierPolicy, V3Error>>,  activate : this.txFromJson<Result<TierPolicy, V3Error>>,  extend_ttl : this.txFromJson<void>,  get_active : this.txFromJson<Result<TierPolicy, V3Error>>,  get_policy : this.txFromJson<Result<TierPolicy, V3Error>>,  extend_policy_ttl : this.txFromJson<Result<null, V3Error>>
  };

  /** @deprecated Use fromJson instead. */
  public readonly fromJSON = this.fromJson;

}
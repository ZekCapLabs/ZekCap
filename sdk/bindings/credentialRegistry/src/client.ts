import {ZekCapError, RootRecord} from './types.js';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address} from '@stellar/stellar-sdk';

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export interface Client {
  admin(options?: MethodOptions): Promise<AssembledTransaction<Result<string, ZekCapError>>>;
  get_root(args: { root: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<RootRecord, ZekCapError>>>;
  /**
   * Fails closed on paused, revoked, retired, disabled issuer, missing/archived state, or expired epoch.
   */
  is_active(args: { root: Uint8Array; epoch: bigint }, options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
  is_issuer(args: { issuer: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
  is_paused(options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
  extend_ttl(options?: MethodOptions): Promise<AssembledTransaction<void>>;
  set_issuer(args: { issuer: string | Address; enabled: boolean }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, ZekCapError>>>;
  set_paused(args: { paused: boolean }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, ZekCapError>>>;
  active_root(options?: MethodOptions): Promise<AssembledTransaction<Result<RootRecord, ZekCapError>>>;
  revoke_root(args: { caller: string | Address; root: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, ZekCapError>>>;
  rotate_root(args: { issuer: string | Address; new_root: Uint8Array; version: number; valid_from: bigint; valid_until: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, ZekCapError>>>;
  publish_root(args: { issuer: string | Address; root: Uint8Array; version: number; valid_from: bigint; valid_until: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, ZekCapError>>>;
  extend_root_ttl(args: { issuer: string | Address; root: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
}

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["AAAAAAAAAAAAAAAFYWRtaW4AAAAAAAAAAAAAAQAAA+kAAAATAAAH0AAAAAtaZWtDYXBFcnJvcgA=", "AAAAAAAAAAAAAAAIZ2V0X3Jvb3QAAAABAAAAAAAAAARyb290AAAD7gAAACAAAAABAAAD6QAAB9AAAAAKUm9vdFJlY29yZAAAAAAH0AAAAAtaZWtDYXBFcnJvcgA=", "AAAAAAAAAGRGYWlscyBjbG9zZWQgb24gcGF1c2VkLCByZXZva2VkLCByZXRpcmVkLCBkaXNhYmxlZCBpc3N1ZXIsIG1pc3NpbmcvYXJjaGl2ZWQgc3RhdGUsIG9yIGV4cGlyZWQgZXBvY2guAAAACWlzX2FjdGl2ZQAAAAAAAAIAAAAAAAAABHJvb3QAAAPuAAAAIAAAAAAAAAAFZXBvY2gAAAAAAAAGAAAAAQAAAAE=", "AAAAAAAAAAAAAAAJaXNfaXNzdWVyAAAAAAAAAQAAAAAAAAAGaXNzdWVyAAAAAAATAAAAAQAAAAE=", "AAAAAAAAAAAAAAAJaXNfcGF1c2VkAAAAAAAAAAAAAAEAAAAB", "AAAAAAAAAAAAAAAKZXh0ZW5kX3R0bAAAAAAAAAAAAAA=", "AAAAAAAAAAAAAAAKc2V0X2lzc3VlcgAAAAAAAgAAAAAAAAAGaXNzdWVyAAAAAAATAAAAAAAAAAdlbmFibGVkAAAAAAEAAAABAAAD6QAAAAIAAAfQAAAAC1pla0NhcEVycm9yAA==", "AAAAAAAAAAAAAAAKc2V0X3BhdXNlZAAAAAAAAQAAAAAAAAAGcGF1c2VkAAAAAAABAAAAAQAAA+kAAAACAAAH0AAAAAtaZWtDYXBFcnJvcgA=", "AAAAAAAAAAAAAAALYWN0aXZlX3Jvb3QAAAAAAAAAAAEAAAPpAAAH0AAAAApSb290UmVjb3JkAAAAAAfQAAAAC1pla0NhcEVycm9yAA==", "AAAAAAAAAAAAAAALcmV2b2tlX3Jvb3QAAAAAAgAAAAAAAAAGY2FsbGVyAAAAAAATAAAAAAAAAARyb290AAAD7gAAACAAAAABAAAD6QAAAAIAAAfQAAAAC1pla0NhcEVycm9yAA==", "AAAAAAAAAAAAAAALcm90YXRlX3Jvb3QAAAAABQAAAAAAAAAGaXNzdWVyAAAAAAATAAAAAAAAAAhuZXdfcm9vdAAAA+4AAAAgAAAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAAAAAACnZhbGlkX2Zyb20AAAAAAAYAAAAAAAAAC3ZhbGlkX3VudGlsAAAAAAYAAAABAAAD6QAAAAIAAAfQAAAAC1pla0NhcEVycm9yAA==", "AAAAAAAAAAAAAAAMcHVibGlzaF9yb290AAAABQAAAAAAAAAGaXNzdWVyAAAAAAATAAAAAAAAAARyb290AAAD7gAAACAAAAAAAAAAB3ZlcnNpb24AAAAABAAAAAAAAAAKdmFsaWRfZnJvbQAAAAAABgAAAAAAAAALdmFsaWRfdW50aWwAAAAABgAAAAEAAAPpAAAAAgAAB9AAAAALWmVrQ2FwRXJyb3IA", "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAEAAAAAAAAABWFkbWluAAAAAAAAEwAAAAA=", "AAAAAAAAAAAAAAAPZXh0ZW5kX3Jvb3RfdHRsAAAAAAIAAAAAAAAABmlzc3VlcgAAAAAAEwAAAAAAAAAEcm9vdAAAA+4AAAAgAAAAAA==", "AAAAAQAAAD9Jc3N1ZXIgTWVya2xlIHJvb3QgbWV0YWRhdGEgcGVyc2lzdGVkIGluIGBjcmVkZW50aWFsLXJlZ2lzdHJ5YC4AAAAAAAAAAApSb290UmVjb3JkAAAAAAAGAAAAAAAAAAZpc3N1ZXIAAAAAABMAAAAAAAAABHJvb3QAAAPuAAAAIAAAAAAAAAAGc3RhdHVzAAAAAAfQAAAAClJvb3RTdGF0dXMAAAAAAAAAAAAKdmFsaWRfZnJvbQAAAAAABgAAAAAAAAALdmFsaWRfdW50aWwAAAAABgAAAAAAAAAHdmVyc2lvbgAAAAAE", "AAAAAwAAAEJMaWZlY3ljbGUgc3RhdGUgb2YgYW4gaXNzdWVyIE1lcmtsZSByb290IGluIGBjcmVkZW50aWFsLXJlZ2lzdHJ5YC4AAAAAAAAAAAAKUm9vdFN0YXR1cwAAAAAAAwAAAAAAAAAGQWN0aXZlAAAAAAAAAAAAAAAAAAdSZXRpcmVkAAAAAAEAAAAAAAAAB1Jldm9rZWQAAAAAAg==", "AAAABAAAAERTdGFibGUgbnVtYmVyZWQgcHJvdG9jb2wgZXJyb3IgY29kZXMgc2hhcmVkIGFjcm9zcyBaZWtDYXAgY29udHJhY3RzLgAAAAAAAAALWmVrQ2FwRXJyb3IAAAAAFwAAAAAAAAAMVW5hdXRob3JpemVkAAAAAQAAAAAAAAASQWxyZWFkeUluaXRpYWxpemVkAAAAAAACAAAAAAAAAA1JbnZhbGlkQW1vdW50AAAAAAAAAwAAAAAAAAAIT3ZlcmZsb3cAAAAEAAAAAAAAAAxJbnZhbGlkUHJvb2YAAAAFAAAAAAAAAA9JbnZhbGlkRW5jb2RpbmcAAAAABgAAAAAAAAAKU3RhbGVFcG9jaAAAAAAABwAAAAAAAAAMSW5hY3RpdmVSb290AAAACAAAAAAAAAAOSW5hY3RpdmVQb2xpY3kAAAAAAAkAAAAAAAAABlJlcGxheQAAAAAACgAAAAAAAAARQWxsb3dhbmNlRXhjZWVkZWQAAAAAAAALAAAAAAAAAA1Vbmtub3duTWFya2V0AAAAAAAADAAAAAAAAAANRHVwbGljYXRlTG9hbgAAAAAAAA0AAAAAAAAAFUluc3VmZmljaWVudExpcXVpZGl0eQAAAAAAAA4AAAAAAAAADEludmFsaWRTdGF0ZQAAAA8AAAAAAAAABk5vdER1ZQAAAAAAEAAAAAAAAAAMSW52YWxpZFRlcm1zAAAAEQAAAAAAAAAGUGF1c2VkAAAAAAASAAAAAAAAAA5Ob3RJbml0aWFsaXplZAAAAAAAEwAAAAAAAAASSW52YWxpZFNpZ25hbENvdW50AAAAAAAUAAAAAAAAABBTbGlwcGFnZUV4Y2VlZGVkAAAAFQAAAAAAAAAMQ3JlZGl0RnJvemVuAAAAFgAAAE9UaGUgYm9ycm93ZXIgaXMgbmVpdGhlciB0aGUgcGFzc3BvcnQncyBtYWluIHdhbGxldCBub3IgbGlua2VkIHRvIGl0IChBRFIgMDAwMykuAAAAAA9XYWxsZXROb3RMaW5rZWQAAAAAFw=="]),
      options
    );
  }

   static deploy<T = Client>(args: { admin: string | Address }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    admin : this.txFromJson<Result<string, ZekCapError>>,  get_root : this.txFromJson<Result<RootRecord, ZekCapError>>,  is_active : this.txFromJson<boolean>,  is_issuer : this.txFromJson<boolean>,  is_paused : this.txFromJson<boolean>,  extend_ttl : this.txFromJson<void>,  set_issuer : this.txFromJson<Result<null, ZekCapError>>,  set_paused : this.txFromJson<Result<null, ZekCapError>>,  active_root : this.txFromJson<Result<RootRecord, ZekCapError>>,  revoke_root : this.txFromJson<Result<null, ZekCapError>>,  rotate_root : this.txFromJson<Result<null, ZekCapError>>,  publish_root : this.txFromJson<Result<null, ZekCapError>>,  extend_root_ttl : this.txFromJson<void>
  };

  /** @deprecated Use fromJson instead. */
  public readonly fromJSON = this.fromJson;

}
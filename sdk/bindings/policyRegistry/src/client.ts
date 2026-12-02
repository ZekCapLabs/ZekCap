import {ZekCapError, Policy, PolicyTerms} from './types.js';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address} from '@stellar/stellar-sdk';

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export interface Client {
  admin(options?: MethodOptions): Promise<AssembledTransaction<Result<string, ZekCapError>>>;
  extend_ttl(options?: MethodOptions): Promise<AssembledTransaction<void>>;
  get_policy(args: { market: string | Address; version: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<Policy, ZekCapError>>>;
  publish_policy(args: { market: string | Address; terms: PolicyTerms }, options?: MethodOptions): Promise<AssembledTransaction<Result<Policy, ZekCapError>>>;
  activate_policy(args: { market: string | Address; version: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<Policy, ZekCapError>>>;
  get_market_owner(args: { market: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<string, ZekCapError>>>;
  get_active_policy(args: { market: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<Policy, ZekCapError>>>;
  register_market_owner(args: { market: string | Address; owner: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, ZekCapError>>>;
  extend_market_policy_ttl(args: { market: string | Address; version: number }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
}

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["AAAAAAAAAAAAAAAFYWRtaW4AAAAAAAAAAAAAAQAAA+kAAAATAAAH0AAAAAtaZWtDYXBFcnJvcgA=", "AAAAAAAAAAAAAAAKZXh0ZW5kX3R0bAAAAAAAAAAAAAA=", "AAAAAAAAAAAAAAAKZ2V0X3BvbGljeQAAAAAAAgAAAAAAAAAGbWFya2V0AAAAAAATAAAAAAAAAAd2ZXJzaW9uAAAAAAQAAAABAAAD6QAAB9AAAAAGUG9saWN5AAAAAAfQAAAAC1pla0NhcEVycm9yAA==", "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAEAAAAAAAAABWFkbWluAAAAAAAAEwAAAAA=", "AAAAAAAAAAAAAAAOcHVibGlzaF9wb2xpY3kAAAAAAAIAAAAAAAAABm1hcmtldAAAAAAAEwAAAAAAAAAFdGVybXMAAAAAAAfQAAAAC1BvbGljeVRlcm1zAAAAAAEAAAPpAAAH0AAAAAZQb2xpY3kAAAAAB9AAAAALWmVrQ2FwRXJyb3IA", "AAAAAAAAAAAAAAAPYWN0aXZhdGVfcG9saWN5AAAAAAIAAAAAAAAABm1hcmtldAAAAAAAEwAAAAAAAAAHdmVyc2lvbgAAAAAEAAAAAQAAA+kAAAfQAAAABlBvbGljeQAAAAAH0AAAAAtaZWtDYXBFcnJvcgA=", "AAAAAAAAAAAAAAAQZ2V0X21hcmtldF9vd25lcgAAAAEAAAAAAAAABm1hcmtldAAAAAAAEwAAAAEAAAPpAAAAEwAAB9AAAAALWmVrQ2FwRXJyb3IA", "AAAAAAAAAAAAAAARZ2V0X2FjdGl2ZV9wb2xpY3kAAAAAAAABAAAAAAAAAAZtYXJrZXQAAAAAABMAAAABAAAD6QAAB9AAAAAGUG9saWN5AAAAAAfQAAAAC1pla0NhcEVycm9yAA==", "AAAAAAAAAAAAAAAVcmVnaXN0ZXJfbWFya2V0X293bmVyAAAAAAAAAgAAAAAAAAAGbWFya2V0AAAAAAATAAAAAAAAAAVvd25lcgAAAAAAABMAAAABAAAD6QAAAAIAAAfQAAAAC1pla0NhcEVycm9yAA==", "AAAAAAAAAAAAAAAYZXh0ZW5kX21hcmtldF9wb2xpY3lfdHRsAAAAAgAAAAAAAAAGbWFya2V0AAAAAAATAAAAAAAAAAd2ZXJzaW9uAAAAAAQAAAAA", "AAAABAAAAERTdGFibGUgbnVtYmVyZWQgcHJvdG9jb2wgZXJyb3IgY29kZXMgc2hhcmVkIGFjcm9zcyBaZWtDYXAgY29udHJhY3RzLgAAAAAAAAALWmVrQ2FwRXJyb3IAAAAAFwAAAAAAAAAMVW5hdXRob3JpemVkAAAAAQAAAAAAAAASQWxyZWFkeUluaXRpYWxpemVkAAAAAAACAAAAAAAAAA1JbnZhbGlkQW1vdW50AAAAAAAAAwAAAAAAAAAIT3ZlcmZsb3cAAAAEAAAAAAAAAAxJbnZhbGlkUHJvb2YAAAAFAAAAAAAAAA9JbnZhbGlkRW5jb2RpbmcAAAAABgAAAAAAAAAKU3RhbGVFcG9jaAAAAAAABwAAAAAAAAAMSW5hY3RpdmVSb290AAAACAAAAAAAAAAOSW5hY3RpdmVQb2xpY3kAAAAAAAkAAAAAAAAABlJlcGxheQAAAAAACgAAAAAAAAARQWxsb3dhbmNlRXhjZWVkZWQAAAAAAAALAAAAAAAAAA1Vbmtub3duTWFya2V0AAAAAAAADAAAAAAAAAANRHVwbGljYXRlTG9hbgAAAAAAAA0AAAAAAAAAFUluc3VmZmljaWVudExpcXVpZGl0eQAAAAAAAA4AAAAAAAAADEludmFsaWRTdGF0ZQAAAA8AAAAAAAAABk5vdER1ZQAAAAAAEAAAAAAAAAAMSW52YWxpZFRlcm1zAAAAEQAAAAAAAAAGUGF1c2VkAAAAAAASAAAAAAAAAA5Ob3RJbml0aWFsaXplZAAAAAAAEwAAAAAAAAASSW52YWxpZFNpZ25hbENvdW50AAAAAAAUAAAAAAAAABBTbGlwcGFnZUV4Y2VlZGVkAAAAFQAAAAAAAAAMQ3JlZGl0RnJvemVuAAAAFgAAAE9UaGUgYm9ycm93ZXIgaXMgbmVpdGhlciB0aGUgcGFzc3BvcnQncyBtYWluIHdhbGxldCBub3IgbGlua2VkIHRvIGl0IChBRFIgMDAwMykuAAAAAA9XYWxsZXROb3RMaW5rZWQAAAAAFw==", "AAAAAQAAAD9JbW11dGFibGUgdmVyc2lvbmVkIGxlbmRpbmcgcG9saWN5IHN0b3JlZCBvbiBgcG9saWN5LXJlZ2lzdHJ5YC4AAAAAAAAAAAZQb2xpY3kAAAAAAAsAAAAAAAAABmFjdGl2ZQAAAAAAAQAAAAAAAAAHYXByX2JwcwAAAAAEAAAAAAAAAA5jb2xsYXRlcmFsX2JwcwAAAAAABAAAAAAAAAAQZHVyYXRpb25fc2Vjb25kcwAAAAYAAAAAAAAABGhhc2gAAAPuAAAAIAAAAAAAAAAGbWFya2V0AAAAAAATAAAAAAAAAAttYXhfZHRpX2JwcwAAAAAEAAAAAAAAAA1tYXhfcHJpbmNpcGFsAAAAAAAACwAAAAAAAAAKbWluX2Fzc2V0cwAAAAAACwAAAAAAAAAKbWluX2luY29tZQAAAAAACwAAAAAAAAAHdmVyc2lvbgAAAAAE", "AAAAAQAAAFtJbnB1dCBwb2xpY3kgcGFyYW1ldGVycyBzdXBwbGllZCB3aGVuIGNyZWF0aW5nIGEgbmV3IHZlcnNpb25lZCBwb2xpY3kgb24gYHBvbGljeS1yZWdpc3RyeWAuAAAAAAAAAAALUG9saWN5VGVybXMAAAAABwAAAAAAAAAHYXByX2JwcwAAAAAEAAAAAAAAAA5jb2xsYXRlcmFsX2JwcwAAAAAABAAAAAAAAAAQZHVyYXRpb25fc2Vjb25kcwAAAAYAAAAAAAAAC21heF9kdGlfYnBzAAAAAAQAAAAAAAAADW1heF9wcmluY2lwYWwAAAAAAAALAAAAAAAAAAptaW5fYXNzZXRzAAAAAAALAAAAAAAAAAptaW5faW5jb21lAAAAAAAL"]),
      options
    );
  }

   static deploy<T = Client>(args: { admin: string | Address }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    admin : this.txFromJson<Result<string, ZekCapError>>,  extend_ttl : this.txFromJson<void>,  get_policy : this.txFromJson<Result<Policy, ZekCapError>>,  publish_policy : this.txFromJson<Result<Policy, ZekCapError>>,  activate_policy : this.txFromJson<Result<Policy, ZekCapError>>,  get_market_owner : this.txFromJson<Result<string, ZekCapError>>,  get_active_policy : this.txFromJson<Result<Policy, ZekCapError>>,  register_market_owner : this.txFromJson<Result<null, ZekCapError>>,  extend_market_policy_ttl : this.txFromJson<void>
  };

  /** @deprecated Use fromJson instead. */
  public readonly fromJSON = this.fromJson;

}
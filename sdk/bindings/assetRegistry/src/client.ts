import {V3Error, AssetConfig} from './types.js';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address} from '@stellar/stellar-sdk';

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export interface Client {
  admin(options?: MethodOptions): Promise<AssembledTransaction<Result<string, V3Error>>>;
  assets(options?: MethodOptions): Promise<AssembledTransaction<Array<string>>>;
  /**
   * Fails closed: an unknown or archived token is `UnknownAsset`, never a default config.
   */
  get_asset(args: { token: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<AssetConfig, V3Error>>>;
  /**
   * Adds or updates an asset. `ctg wire` repeats it on every deploy, so writing the same config
   * again is a no-op.
   */
  set_asset(args: { cfg: AssetConfig }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, V3Error>>>;
  extend_ttl(options?: MethodOptions): Promise<AssembledTransaction<void>>;
  set_enabled(args: { token: string | Address; borrow: boolean; deposit: boolean }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, V3Error>>>;
  extend_asset_ttl(args: { token: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, V3Error>>>;
}

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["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VG9vTWFueUxvYW5zAAAARAAAAAAAAAARUmlza0JvdW5kRXhjZWVkZWQAAAAAAABFAAAAAAAAABtJbnN1ZmZpY2llbnRTZW5pb3JMaXF1aWRpdHkAAAAARgAAAAAAAAATSW5zdWZmaWNpZW50UmVzZXJ2ZQAAAABHAAAAAAAAAA9Ob3RMaXF1aWRhdGFibGUAAAAASAAAAAAAAAAKQ3VyZVBlcmlvZAAAAAAASQAAAAAAAAASV2l0aGRyYXdhbElsbGlxdWlkAAAAAABKAAAAAAAAAAxJbnZhbGlkVGVybXMAAABLAAAAAAAAAA9XYWxsZXROb3RMaW5rZWQAAAAATAAAAAAAAAAJSW5zb2x2ZW50AAAAAAAATQAAAAAAAAAKWmVyb1NoYXJlcwAAAAAATgAAAAAAAAAHRHVzdEJpZAAAAABP", "AAAAAQAAAAAAAAAAAAAAC0Fzc2V0Q29uZmlnAAAAAAoAAAAAAAAADmJvcnJvd19lbmFibGVkAAAAAAABAAAAAAAAAAhkZWNpbWFscwAAAAQAAAAAAAAAD2RlcG9zaXRfZW5hYmxlZAAAAAABAAAAAAAAAAhtYXhfbG9hbgAAAAsAAAAAAAAADW1heF9wcmljZV9hZ2UAAAAAAAAGAAAAMlNtYWxsZXN0IGFuZCBsYXJnZXN0IGxvYW4gcHJpbmNpcGFsIGluIGJhc2UgdW5pdHMuAAAAAAAIbWluX2xvYW4AAAALAAAAQ1JlZmxlY3RvciBgQXNzZXQ6Ok90aGVyYCBzeW1ib2wgb2YgdGhlIGZlZWQgdGhhdCBwcmljZXMgdGhpcyB0b2tlbi4AAAAADW9yYWNsZV9zeW1ib2wAAAAAAAARAAAAAAAAAAZzeW1ib2wAAAAAABAAAABGUHJvamVjdC1pc3N1ZWQgZGVtbyB0b2tlbiwgbmV2ZXIgcmVkZWVtYWJsZSBmb3IgdGhlIGFzc2V0IGl0IGltaXRhdGVzLgAAAAAACXN5bnRoZXRpYwAAAAAAAAEAAAAAAAAABXRva2VuAAAAAAAAEw=="]),
      options
    );
  }

   static deploy<T = Client>(args: { admin: string | Address }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    admin : this.txFromJson<Result<string, V3Error>>,  assets : this.txFromJson<Array<string>>,  get_asset : this.txFromJson<Result<AssetConfig, V3Error>>,  set_asset : this.txFromJson<Result<null, V3Error>>,  extend_ttl : this.txFromJson<void>,  set_enabled : this.txFromJson<Result<null, V3Error>>,  extend_asset_ttl : this.txFromJson<Result<null, V3Error>>
  };

  /** @deprecated Use fromJson instead. */
  public readonly fromJSON = this.fromJson;

}
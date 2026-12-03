import {UsdPrice, V3Error} from './types.js';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address} from '@stellar/stellar-sdk';

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export interface Client {
  /**
   * Collateral and debt prices from the same or neighbouring oracle updates.
   */
  pair(args: { collateral: string | Address; debt: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<[UsdPrice, UsdPrice], V3Error>>>;
  price(args: { token: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<UsdPrice, V3Error>>>;
  reflector(options?: MethodOptions): Promise<AssembledTransaction<Result<string, V3Error>>>;
  xlm_token(options?: MethodOptions): Promise<AssembledTransaction<Result<string, V3Error>>>;
  extend_ttl(options?: MethodOptions): Promise<AssembledTransaction<void>>;
  set_reflector(args: { reflector: string | Address; decimals: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, V3Error>>>;
  asset_registry(options?: MethodOptions): Promise<AssembledTransaction<Result<string, V3Error>>>;
}

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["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VG9vTWFueUxvYW5zAAAARAAAAAAAAAARUmlza0JvdW5kRXhjZWVkZWQAAAAAAABFAAAAAAAAABtJbnN1ZmZpY2llbnRTZW5pb3JMaXF1aWRpdHkAAAAARgAAAAAAAAATSW5zdWZmaWNpZW50UmVzZXJ2ZQAAAABHAAAAAAAAAA9Ob3RMaXF1aWRhdGFibGUAAAAASAAAAAAAAAAKQ3VyZVBlcmlvZAAAAAAASQAAAAAAAAASV2l0aGRyYXdhbElsbGlxdWlkAAAAAABKAAAAAAAAAAxJbnZhbGlkVGVybXMAAABLAAAAAAAAAA9XYWxsZXROb3RMaW5rZWQAAAAATAAAAAAAAAAJSW5zb2x2ZW50AAAAAAAATQAAAAAAAAAKWmVyb1NoYXJlcwAAAAAATgAAAAAAAAAHRHVzdEJpZAAAAABP", "AAAAAQAAAEFBIFVTRCBwcmljZSBpbiBtaWNyb3MgcGVyIHdob2xlIHRva2VuLCB3aXRoIHRoZSBvcmFjbGUgdGltZXN0YW1wLgAAAAAAAAAAAAAIVXNkUHJpY2UAAAACAAAAAAAAAAZtaWNyb3MAAAAAAAsAAAAAAAAACXRpbWVzdGFtcAAAAAAAAAY="]),
      options
    );
  }

   static deploy<T = Client>(args: { admin: string | Address; reflector: string | Address; reflector_decimals: number; asset_registry: string | Address; xlm_token: string | Address; xlm_max_age: bigint; max_skew: bigint }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    pair : this.txFromJson<Result<[UsdPrice, UsdPrice], V3Error>>,  price : this.txFromJson<Result<UsdPrice, V3Error>>,  reflector : this.txFromJson<Result<string, V3Error>>,  xlm_token : this.txFromJson<Result<string, V3Error>>,  extend_ttl : this.txFromJson<void>,  set_reflector : this.txFromJson<Result<null, V3Error>>,  asset_registry : this.txFromJson<Result<string, V3Error>>
  };

  /** @deprecated Use fromJson instead. */
  public readonly fromJSON = this.fromJson;

}
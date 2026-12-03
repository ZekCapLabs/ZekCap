import {Groth16Proof, V3Error} from './types.js';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export interface Client {
  verify(args: { proof: Groth16Proof; pub_signals: Array<Uint8Array> }, options?: MethodOptions): Promise<AssembledTransaction<Result<boolean, V3Error>>>;
  extend_ttl(options?: MethodOptions): Promise<AssembledTransaction<void>>;
  /**
   * (circuit R1CS hash, verification key hash, number of public signals)
   */
  vk_metadata(options?: MethodOptions): Promise<AssembledTransaction<[Uint8Array, Uint8Array, number]>>;
}

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["AAAAAAAAAAAAAAAGdmVyaWZ5AAAAAAACAAAAAAAAAAVwcm9vZgAAAAAAB9AAAAAMR3JvdGgxNlByb29mAAAAAAAAAAtwdWJfc2lnbmFscwAAAAPqAAAD7gAAACAAAAABAAAD6QAAAAEAAAfQAAAAB1YzRXJyb3IA", "AAAAAAAAAAAAAAAKZXh0ZW5kX3R0bAAAAAAAAAAAAAA=", "AAAAAAAAAEQoY2lyY3VpdCBSMUNTIGhhc2gsIHZlcmlmaWNhdGlvbiBrZXkgaGFzaCwgbnVtYmVyIG9mIHB1YmxpYyBzaWduYWxzKQAAAAt2a19tZXRhZGF0YQAAAAAAAAAAAQAAA+0AAAADAAAD7gAAACAAAAPuAAAAIAAAAAQ=", "AAAABAAAAINTdGFibGUgVjMgZXJyb3IgY29kZXMsIG51bWJlcmVkIGZyb20gNDAgc28gdGhleSBuZXZlciBjb2xsaWRlIHdpdGggYFpla0NhcEVycm9yYCAoMS4uPTIzKSBvciB0aGUKWExNIHNsaWNlIGBNYXJrZXRFcnJvcmAgKDMwLi49MzIpLgAAAAAAAAAAB1YzRXJyb3IAAAAAKAAAAAAAAAAMVW5hdXRob3JpemVkAAAAKAAAAAAAAAAOTm90SW5pdGlhbGl6ZWQAAAAAACkAAAAAAAAAEkFscmVhZHlJbml0aWFsaXplZAAAAAAAKgAAAAAAAAANSW52YWxpZEFtb3VudAAAAAAAACsAAAAAAAAACE92ZXJmbG93AAAALAAAAAAAAAAMSW52YWxpZFByb29mAAAALQAAAAAAAAAPSW52YWxpZEVuY29kaW5nAAAAAC4AAAAAAAAAClN0YWxlRXBvY2gAAAAAAC8AAAAAAAAADEluYWN0aXZlUm9vdAAAADAAAAAAAAAADkluYWN0aXZlUG9saWN5AAAAAAAxAAAAAAAAAAZSZXBsYXkAAAAAADIAAAAAAAAAEUFsbG93YW5jZUV4Y2VlZGVkAAAAAAAAMwAAAAAAAAANVW5rbm93bk1hcmtldAAAAAAAADQAAAAAAAAADUR1cGxpY2F0ZUxvYW4AAAAAAAA1AAAAAAAAAAxJbnZhbGlkU3RhdGUAAAA2AAAAAAAAAAZQYXVzZWQAAAAAADcAAAAAAAAADFVua25vd25Bc3NldAAAADgAAAAAAAAADUFzc2V0RGlzYWJsZWQAAAAAAAA5AAAAAAAAABFPcmFjbGVVbmF2YWlsYWJsZQAAAAAAADoAAAAAAAAAC09yYWNsZVN0YWxlAAAAADsAAAAAAAAACk9yYWNsZVNrZXcAAAAAADwAAAAAAAAADFF1b3RlRXhwaXJlZAAAAD0AAAAAAAAAEFNsaXBwYWdlRXhjZWVkZWQAAAA+AAAAAAAAAAxTdGFsZUhpc3RvcnkAAAA/AAAAAAAAAApUaWVyTG9ja2VkAAAAAABAAAAAAAAAAA9QYXN0RGVsaW5xdWVuY3kAAAAAQQAAAAAAAAAPT3ZlcmR1ZUV4cG9zdXJlAAAAAEIAAAAAAAAAEVVucmVzb2x2ZWREZWZhdWx0AAAAAAAAQwAAAAAAAAAMVG9vTWFueUxvYW5zAAAARAAAAAAAAAARUmlza0JvdW5kRXhjZWVkZWQAAAAAAABFAAAAAAAAABtJbnN1ZmZpY2llbnRTZW5pb3JMaXF1aWRpdHkAAAAARgAAAAAAAAATSW5zdWZmaWNpZW50UmVzZXJ2ZQAAAABHAAAAAAAAAA9Ob3RMaXF1aWRhdGFibGUAAAAASAAAAAAAAAAKQ3VyZVBlcmlvZAAAAAAASQAAAAAAAAASV2l0aGRyYXdhbElsbGlxdWlkAAAAAABKAAAAAAAAAAxJbnZhbGlkVGVybXMAAABLAAAAAAAAAA9XYWxsZXROb3RMaW5rZWQAAAAATAAAAAAAAAAJSW5zb2x2ZW50AAAAAAAATQAAAAAAAAAKWmVyb1NoYXJlcwAAAAAATgAAAAAAAAAHRHVzdEJpZAAAAABP", "AAAAAQAAAPVHcm90aDE2IHByb29mIG92ZXIgQk4yNTQgaW4gU29yb2JhbiB1bmNvbXByZXNzZWQgYmlnLWVuZGlhbiBsYXlvdXQ6Ci0gYGFgOiBHMSBgYmUzMihYKSB8fCBiZTMyKFkpYCAoNjQgYnl0ZXMpCi0gYGJgOiBHMiBgYmUzMihYX2MxKSB8fCBiZTMyKFhfYzApIHx8IGJlMzIoWV9jMSkgfHwgYmUzMihZX2MwKWAgKDEyOCBieXRlcywgaW1hZ2luYXJ5IGZpcnN0KQotIGBjYDogRzEgYGJlMzIoWCkgfHwgYmUzMihZKWAgKDY0IGJ5dGVzKQAAAAAAAAAAAAAMR3JvdGgxNlByb29mAAAAAwAAAAAAAAABYQAAAAAAA+4AAABAAAAAAAAAAAFiAAAAAAAD7gAAAIAAAAAAAAAAAWMAAAAAAAPuAAAAQA=="]),
      options
    );
  }

   static deploy<T = Client>(options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(null, options);
  }
  public readonly fromJson = {
    verify : this.txFromJson<Result<boolean, V3Error>>,  extend_ttl : this.txFromJson<void>,  vk_metadata : this.txFromJson<[Uint8Array, Uint8Array, number]>
  };

  /** @deprecated Use fromJson instead. */
  public readonly fromJSON = this.fromJson;

}
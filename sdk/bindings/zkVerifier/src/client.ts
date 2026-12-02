import {Groth16Proof, ZekCapError} from './types.js';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export interface Client {
  verify(args: { proof: Groth16Proof; pub_signals: Array<Uint8Array> }, options?: MethodOptions): Promise<AssembledTransaction<Result<boolean, ZekCapError>>>;
  extend_ttl(options?: MethodOptions): Promise<AssembledTransaction<void>>;
  vk_metadata(options?: MethodOptions): Promise<AssembledTransaction<[Uint8Array, Uint8Array, number]>>;
}

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["AAAAAAAAAAAAAAAGdmVyaWZ5AAAAAAACAAAAAAAAAAVwcm9vZgAAAAAAB9AAAAAMR3JvdGgxNlByb29mAAAAAAAAAAtwdWJfc2lnbmFscwAAAAPqAAAD7gAAACAAAAABAAAD6QAAAAEAAAfQAAAAC1pla0NhcEVycm9yAA==", "AAAAAAAAAAAAAAAKZXh0ZW5kX3R0bAAAAAAAAAAAAAA=", "AAAAAAAAAAAAAAALdmtfbWV0YWRhdGEAAAAAAAAAAAEAAAPtAAAAAwAAA+4AAAAgAAAD7gAAACAAAAAE", "AAAABAAAAERTdGFibGUgbnVtYmVyZWQgcHJvdG9jb2wgZXJyb3IgY29kZXMgc2hhcmVkIGFjcm9zcyBaZWtDYXAgY29udHJhY3RzLgAAAAAAAAALWmVrQ2FwRXJyb3IAAAAAFwAAAAAAAAAMVW5hdXRob3JpemVkAAAAAQAAAAAAAAASQWxyZWFkeUluaXRpYWxpemVkAAAAAAACAAAAAAAAAA1JbnZhbGlkQW1vdW50AAAAAAAAAwAAAAAAAAAIT3ZlcmZsb3cAAAAEAAAAAAAAAAxJbnZhbGlkUHJvb2YAAAAFAAAAAAAAAA9JbnZhbGlkRW5jb2RpbmcAAAAABgAAAAAAAAAKU3RhbGVFcG9jaAAAAAAABwAAAAAAAAAMSW5hY3RpdmVSb290AAAACAAAAAAAAAAOSW5hY3RpdmVQb2xpY3kAAAAAAAkAAAAAAAAABlJlcGxheQAAAAAACgAAAAAAAAARQWxsb3dhbmNlRXhjZWVkZWQAAAAAAAALAAAAAAAAAA1Vbmtub3duTWFya2V0AAAAAAAADAAAAAAAAAANRHVwbGljYXRlTG9hbgAAAAAAAA0AAAAAAAAAFUluc3VmZmljaWVudExpcXVpZGl0eQAAAAAAAA4AAAAAAAAADEludmFsaWRTdGF0ZQAAAA8AAAAAAAAABk5vdER1ZQAAAAAAEAAAAAAAAAAMSW52YWxpZFRlcm1zAAAAEQAAAAAAAAAGUGF1c2VkAAAAAAASAAAAAAAAAA5Ob3RJbml0aWFsaXplZAAAAAAAEwAAAAAAAAASSW52YWxpZFNpZ25hbENvdW50AAAAAAAUAAAAAAAAABBTbGlwcGFnZUV4Y2VlZGVkAAAAFQAAAAAAAAAMQ3JlZGl0RnJvemVuAAAAFgAAAE9UaGUgYm9ycm93ZXIgaXMgbmVpdGhlciB0aGUgcGFzc3BvcnQncyBtYWluIHdhbGxldCBub3IgbGlua2VkIHRvIGl0IChBRFIgMDAwMykuAAAAAA9XYWxsZXROb3RMaW5rZWQAAAAAFw==", "AAAAAQAAAPVHcm90aDE2IHByb29mIG92ZXIgQk4yNTQgaW4gU29yb2JhbiB1bmNvbXByZXNzZWQgYmlnLWVuZGlhbiBsYXlvdXQ6Ci0gYGFgOiBHMSBgYmUzMihYKSB8fCBiZTMyKFkpYCAoNjQgYnl0ZXMpCi0gYGJgOiBHMiBgYmUzMihYX2MxKSB8fCBiZTMyKFhfYzApIHx8IGJlMzIoWV9jMSkgfHwgYmUzMihZX2MwKWAgKDEyOCBieXRlcywgaW1hZ2luYXJ5IGZpcnN0KQotIGBjYDogRzEgYGJlMzIoWCkgfHwgYmUzMihZKWAgKDY0IGJ5dGVzKQAAAAAAAAAAAAAMR3JvdGgxNlByb29mAAAAAwAAAAAAAAABYQAAAAAAA+4AAABAAAAAAAAAAAFiAAAAAAAD7gAAAIAAAAAAAAAAAWMAAAAAAAPuAAAAQA=="]),
      options
    );
  }

   static deploy<T = Client>(options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(null, options);
  }
  public readonly fromJson = {
    verify : this.txFromJson<Result<boolean, ZekCapError>>,  extend_ttl : this.txFromJson<void>,  vk_metadata : this.txFromJson<[Uint8Array, Uint8Array, number]>
  };

  /** @deprecated Use fromJson instead. */
  public readonly fromJSON = this.fromJson;

}
import {V3Error, Tranche, VaultState, Funding, SaleOutcome} from './types.js';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address} from '@stellar/stellar-sdk';

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export interface Client {
  admin(options?: MethodOptions): Promise<AssembledTransaction<Result<string, V3Error>>>;
  asset(options?: MethodOptions): Promise<AssembledTransaction<Result<string, V3Error>>>;
  market(options?: MethodOptions): Promise<AssembledTransaction<Result<string, V3Error>>>;
  /**
   * Pays only from free cash: never reserved junior cash, never principal still lent out.
   */
  redeem(args: { owner: string | Address; tranche: Tranche; shares: bigint; min_assets: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, V3Error>>>;
  deposit(args: { owner: string | Address; tranche: Tranche; amount: bigint; min_shares: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, V3Error>>>;
  /**
   * Market-only. Lends `principal` from senior cash, reserves `reserve` of free junior cash,
   * withholds `premium` for the junior tranche and sends `principal - premium` to the borrower.
   */
  fund_loan(args: { loan_id: bigint; borrower: string | Address; principal: bigint; reserve: bigint; premium: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, V3Error>>>;
  get_state(options?: MethodOptions): Promise<AssembledTransaction<VaultState>>;
  extend_ttl(options?: MethodOptions): Promise<AssembledTransaction<void>>;
  /**
   * Binds the one market allowed to fund and settle loans. Set once by `ctg wire`; repeating
   * the same market is a no-op, a different market is refused.
   */
  set_market(args: { market: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, V3Error>>>;
  get_funding(args: { loan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<Funding, V3Error>>>;
  /**
   * Token balance above what the tranches and pending surplus account for. Never priced into
   * shares.
   */
  quarantined(options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, V3Error>>>;
  /**
   * Market-only. The buyer pays `bid`; principal first, then the junior payout covers the
   * principal gap up to the reserve, then interest, then the borrower gets the surplus.
   */
  settle_sale(args: { loan_id: bigint; buyer: string | Address; bid: bigint; principal: bigint; interest: bigint; borrower: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<SaleOutcome, V3Error>>>;
  get_position(args: { owner: string | Address; tranche: Tranche }, options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  claim_surplus(args: { borrower: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, V3Error>>>;
  /**
   * Asset value of a share amount at the current tranche NAV (floor).
   */
  preview_redeem(args: { tranche: Tranche; shares: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, V3Error>>>;
  preview_deposit(args: { tranche: Tranche; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, V3Error>>>;
  /**
   * Market-only. A recovery payment after a sale: senior residual first, then the junior payout.
   * Returns what is still owed.
   */
  receive_recovery(args: { loan_id: bigint; payer: string | Address; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, V3Error>>>;
  claimable_surplus(args: { borrower: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  /**
   * Market-only. Takes `principal + interest` from the payer and releases the whole reserve.
   */
  receive_repayment(args: { loan_id: bigint; payer: string | Address; principal: bigint; interest: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, V3Error>>>;
  extend_funding_ttl(args: { loan_id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
  extend_position_ttl(args: { owner: string | Address; tranche: Tranche }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
  set_deposits_paused(args: { paused: boolean }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, V3Error>>>;
  extend_claimable_ttl(args: { borrower: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
}

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: Client is both the typed interface and the ContractClient subclass that dispatches its methods via Proxy.
export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["AAAAAQAAAAAAAAAAAAAAB0Z1bmRpbmcAAAAABwAAAAAAAAAHbG9hbl9pZAAAAAAGAAAAAAAAAAtvd2VkX2p1bmlvcgAAAAALAAAAOFVuY29tcGVuc2F0ZWQgcHJpbmNpcGFsIGFmdGVyIGEgc2FsZSwgc2VuaW9yIHBhcnQgZmlyc3QuAAAAC293ZWRfc2VuaW9yAAAAAAsAAAAAAAAAB3ByZW1pdW0AAAAACwAAAAAAAAAJcHJpbmNpcGFsAAAAAAAACwAAAAAAAAAHcmVzZXJ2ZQAAAAALAAAAAAAAAAZzdGF0dXMAAAAAB9AAAAANRnVuZGluZ1N0YXR1cwAAAA==", "AAAAAwAAAAAAAAAAAAAADUZ1bmRpbmdTdGF0dXMAAAAAAAAEAAAAAAAAAAZBY3RpdmUAAAAAAAAAAAAAAAAABlJlcGFpZAAAAAAAAQAAAAAAAAAEU29sZAAAAAIAAAAAAAAACVJlY292ZXJlZAAAAAAAAAM=", "AAAAAAAAAAAAAAAFYWRtaW4AAAAAAAAAAAAAAQAAA+kAAAATAAAH0AAAAAdWM0Vycm9yAA==", "AAAAAAAAAAAAAAAFYXNzZXQAAAAAAAAAAAAAAQAAA+kAAAATAAAH0AAAAAdWM0Vycm9yAA==", "AAAAAAAAAAAAAAAGbWFya2V0AAAAAAAAAAAAAQAAA+kAAAATAAAH0AAAAAdWM0Vycm9yAA==", "AAAAAAAAAFVQYXlzIG9ubHkgZnJvbSBmcmVlIGNhc2g6IG5ldmVyIHJlc2VydmVkIGp1bmlvciBjYXNoLCBuZXZlciBwcmluY2lwYWwgc3RpbGwgbGVudCBvdXQuAAAAAAAABnJlZGVlbQAAAAAABAAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAAd0cmFuY2hlAAAAB9AAAAAHVHJhbmNoZQAAAAAAAAAABnNoYXJlcwAAAAAACwAAAAAAAAAKbWluX2Fzc2V0cwAAAAAACwAAAAEAAAPpAAAACwAAB9AAAAAHVjNFcnJvcgA=", "AAAAAAAAAAAAAAAHZGVwb3NpdAAAAAAEAAAAAAAAAAVvd25lcgAAAAAAABMAAAAAAAAAB3RyYW5jaGUAAAAH0AAAAAdUcmFuY2hlAAAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAptaW5fc2hhcmVzAAAAAAALAAAAAQAAA+kAAAALAAAH0AAAAAdWM0Vycm9yAA==", "AAAAAAAAALRNYXJrZXQtb25seS4gTGVuZHMgYHByaW5jaXBhbGAgZnJvbSBzZW5pb3IgY2FzaCwgcmVzZXJ2ZXMgYHJlc2VydmVgIG9mIGZyZWUganVuaW9yIGNhc2gsCndpdGhob2xkcyBgcHJlbWl1bWAgZm9yIHRoZSBqdW5pb3IgdHJhbmNoZSBhbmQgc2VuZHMgYHByaW5jaXBhbCAtIHByZW1pdW1gIHRvIHRoZSBib3Jyb3dlci4AAAAJZnVuZF9sb2FuAAAAAAAABQAAAAAAAAAHbG9hbl9pZAAAAAAGAAAAAAAAAAhib3Jyb3dlcgAAABMAAAAAAAAACXByaW5jaXBhbAAAAAAAAAsAAAAAAAAAB3Jlc2VydmUAAAAACwAAAAAAAAAHcHJlbWl1bQAAAAALAAAAAQAAA+kAAAACAAAH0AAAAAdWM0Vycm9yAA==", "AAAAAAAAAAAAAAAJZ2V0X3N0YXRlAAAAAAAAAAAAAAEAAAfQAAAAClZhdWx0U3RhdGUAAA==", "AAAAAAAAAAAAAAAKZXh0ZW5kX3R0bAAAAAAAAAAAAAA=", "AAAAAAAAAJNCaW5kcyB0aGUgb25lIG1hcmtldCBhbGxvd2VkIHRvIGZ1bmQgYW5kIHNldHRsZSBsb2Fucy4gU2V0IG9uY2UgYnkgYGN0ZyB3aXJlYDsgcmVwZWF0aW5nCnRoZSBzYW1lIG1hcmtldCBpcyBhIG5vLW9wLCBhIGRpZmZlcmVudCBtYXJrZXQgaXMgcmVmdXNlZC4AAAAACnNldF9tYXJrZXQAAAAAAAEAAAAAAAAABm1hcmtldAAAAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAHVjNFcnJvcgA=", "AAAAAAAAAAAAAAALZ2V0X2Z1bmRpbmcAAAAAAQAAAAAAAAAHbG9hbl9pZAAAAAAGAAAAAQAAA+kAAAfQAAAAB0Z1bmRpbmcAAAAH0AAAAAdWM0Vycm9yAA==", "AAAAAAAAAGBUb2tlbiBiYWxhbmNlIGFib3ZlIHdoYXQgdGhlIHRyYW5jaGVzIGFuZCBwZW5kaW5nIHN1cnBsdXMgYWNjb3VudCBmb3IuIE5ldmVyIHByaWNlZCBpbnRvCnNoYXJlcy4AAAALcXVhcmFudGluZWQAAAAAAAAAAAEAAAPpAAAACwAAB9AAAAAHVjNFcnJvcgA=", "AAAAAAAAAKlNYXJrZXQtb25seS4gVGhlIGJ1eWVyIHBheXMgYGJpZGA7IHByaW5jaXBhbCBmaXJzdCwgdGhlbiB0aGUganVuaW9yIHBheW91dCBjb3ZlcnMgdGhlCnByaW5jaXBhbCBnYXAgdXAgdG8gdGhlIHJlc2VydmUsIHRoZW4gaW50ZXJlc3QsIHRoZW4gdGhlIGJvcnJvd2VyIGdldHMgdGhlIHN1cnBsdXMuAAAAAAAAC3NldHRsZV9zYWxlAAAAAAYAAAAAAAAAB2xvYW5faWQAAAAABgAAAAAAAAAFYnV5ZXIAAAAAAAATAAAAAAAAAANiaWQAAAAACwAAAAAAAAAJcHJpbmNpcGFsAAAAAAAACwAAAAAAAAAIaW50ZXJlc3QAAAALAAAAAAAAAAhib3Jyb3dlcgAAABMAAAABAAAD6QAAB9AAAAALU2FsZU91dGNvbWUAAAAH0AAAAAdWM0Vycm9yAA==", "AAAAAAAAAAAAAAAMZ2V0X3Bvc2l0aW9uAAAAAgAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAAd0cmFuY2hlAAAAB9AAAAAHVHJhbmNoZQAAAAABAAAACw==", "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAIAAAAAAAAABWFkbWluAAAAAAAAEwAAAAAAAAAFYXNzZXQAAAAAAAATAAAAAA==", "AAAAAAAAAAAAAAANY2xhaW1fc3VycGx1cwAAAAAAAAEAAAAAAAAACGJvcnJvd2VyAAAAEwAAAAEAAAPpAAAACwAAB9AAAAAHVjNFcnJvcgA=", "AAAAAAAAAEFBc3NldCB2YWx1ZSBvZiBhIHNoYXJlIGFtb3VudCBhdCB0aGUgY3VycmVudCB0cmFuY2hlIE5BViAoZmxvb3IpLgAAAAAAAA5wcmV2aWV3X3JlZGVlbQAAAAAAAgAAAAAAAAAHdHJhbmNoZQAAAAfQAAAAB1RyYW5jaGUAAAAAAAAAAAZzaGFyZXMAAAAAAAsAAAABAAAD6QAAAAsAAAfQAAAAB1YzRXJyb3IA", "AAAAAAAAAAAAAAAPcHJldmlld19kZXBvc2l0AAAAAAIAAAAAAAAAB3RyYW5jaGUAAAAH0AAAAAdUcmFuY2hlAAAAAAAAAAAGYW1vdW50AAAAAAALAAAAAQAAA+kAAAALAAAH0AAAAAdWM0Vycm9yAA==", "AAAAAAAAAHhNYXJrZXQtb25seS4gQSByZWNvdmVyeSBwYXltZW50IGFmdGVyIGEgc2FsZTogc2VuaW9yIHJlc2lkdWFsIGZpcnN0LCB0aGVuIHRoZSBqdW5pb3IgcGF5b3V0LgpSZXR1cm5zIHdoYXQgaXMgc3RpbGwgb3dlZC4AAAAQcmVjZWl2ZV9yZWNvdmVyeQAAAAMAAAAAAAAAB2xvYW5faWQAAAAABgAAAAAAAAAFcGF5ZXIAAAAAAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAAAsAAAfQAAAAB1YzRXJyb3IA", "AAAAAAAAAAAAAAARY2xhaW1hYmxlX3N1cnBsdXMAAAAAAAABAAAAAAAAAAhib3Jyb3dlcgAAABMAAAABAAAACw==", "AAAAAAAAAFhNYXJrZXQtb25seS4gVGFrZXMgYHByaW5jaXBhbCArIGludGVyZXN0YCBmcm9tIHRoZSBwYXllciBhbmQgcmVsZWFzZXMgdGhlIHdob2xlIHJlc2VydmUuAAAAEXJlY2VpdmVfcmVwYXltZW50AAAAAAAABAAAAAAAAAAHbG9hbl9pZAAAAAAGAAAAAAAAAAVwYXllcgAAAAAAABMAAAAAAAAACXByaW5jaXBhbAAAAAAAAAsAAAAAAAAACGludGVyZXN0AAAACwAAAAEAAAPpAAAAAgAAB9AAAAAHVjNFcnJvcgA=", "AAAAAAAAAAAAAAASZXh0ZW5kX2Z1bmRpbmdfdHRsAAAAAAABAAAAAAAAAAdsb2FuX2lkAAAAAAYAAAAA", "AAAAAAAAAAAAAAATZXh0ZW5kX3Bvc2l0aW9uX3R0bAAAAAACAAAAAAAAAAVvd25lcgAAAAAAABMAAAAAAAAAB3RyYW5jaGUAAAAH0AAAAAdUcmFuY2hlAAAAAAA=", "AAAAAAAAAAAAAAATc2V0X2RlcG9zaXRzX3BhdXNlZAAAAAABAAAAAAAAAAZwYXVzZWQAAAAAAAEAAAABAAAD6QAAAAIAAAfQAAAAB1YzRXJyb3IA", "AAAAAAAAAAAAAAAUZXh0ZW5kX2NsYWltYWJsZV90dGwAAAABAAAAAAAAAAhib3Jyb3dlcgAAABMAAAAA", "AAAAAwAAAAAAAAAAAAAAB1RyYW5jaGUAAAAAAgAAAEJMZW5kcyB0aGUgcHJpbmNpcGFsLCBlYXJucyBsb2FuIGludGVyZXN0LCB0YWtlcyB0aGUgcmVzaWR1YWwgbG9zcy4AAAAAAAZTZW5pb3IAAAAAAAAAAAArRmlyc3QtbG9zcyBjb3ZlciwgZWFybnMgZ3VhcmFudGVlIHByZW1pdW1zLgAAAAAGSnVuaW9yAAAAAAAB", "AAAABAAAAINTdGFibGUgVjMgZXJyb3IgY29kZXMsIG51bWJlcmVkIGZyb20gNDAgc28gdGhleSBuZXZlciBjb2xsaWRlIHdpdGggYFpla0NhcEVycm9yYCAoMS4uPTIzKSBvciB0aGUKWExNIHNsaWNlIGBNYXJrZXRFcnJvcmAgKDMwLi49MzIpLgAAAAAAAAAAB1YzRXJyb3IAAAAAKAAAAAAAAAAMVW5hdXRob3JpemVkAAAAKAAAAAAAAAAOTm90SW5pdGlhbGl6ZWQAAAAAACkAAAAAAAAAEkFscmVhZHlJbml0aWFsaXplZAAAAAAAKgAAAAAAAAANSW52YWxpZEFtb3VudAAAAAAAACsAAAAAAAAACE92ZXJmbG93AAAALAAAAAAAAAAMSW52YWxpZFByb29mAAAALQAAAAAAAAAPSW52YWxpZEVuY29kaW5nAAAAAC4AAAAAAAAAClN0YWxlRXBvY2gAAAAAAC8AAAAAAAAADEluYWN0aXZlUm9vdAAAADAAAAAAAAAADkluYWN0aXZlUG9saWN5AAAAAAAxAAAAAAAAAAZSZXBsYXkAAAAAADIAAAAAAAAAEUFsbG93YW5jZUV4Y2VlZGVkAAAAAAAAMwAAAAAAAAANVW5rbm93bk1hcmtldAAAAAAAADQAAAAAAAAADUR1cGxpY2F0ZUxvYW4AAAAAAAA1AAAAAAAAAAxJbnZhbGlkU3RhdGUAAAA2AAAAAAAAAAZQYXVzZWQAAAAAADcAAAAAAAAADFVua25vd25Bc3NldAAAADgAAAAAAAAADUFzc2V0RGlzYWJsZWQAAAAAAAA5AAAAAAAAABFPcmFjbGVVbmF2YWlsYWJsZQAAAAAAADoAAAAAAAAAC09yYWNsZVN0YWxlAAAAADsAAAAAAAAACk9yYWNsZVNrZXcAAAAAADwAAAAAAAAADFF1b3RlRXhwaXJlZAAAAD0AAAAAAAAAEFNsaXBwYWdlRXhjZWVkZWQAAAA+AAAAAAAAAAxTdGFsZUhpc3RvcnkAAAA/AAAAAAAAAApUaWVyTG9ja2VkAAAAAABAAAAAAAAAAA9QYXN0RGVsaW5xdWVuY3kAAAAAQQAAAAAAAAAPT3ZlcmR1ZUV4cG9zdXJlAAAAAEIAAAAAAAAAEVVucmVzb2x2ZWREZWZhdWx0AAAAAAAAQwAAAAAAAAAMVG9vTWFueUxvYW5zAAAARAAAAAAAAAARUmlza0JvdW5kRXhjZWVkZWQAAAAAAABFAAAAAAAAABtJbnN1ZmZpY2llbnRTZW5pb3JMaXF1aWRpdHkAAAAARgAAAAAAAAATSW5zdWZmaWNpZW50UmVzZXJ2ZQAAAABHAAAAAAAAAA9Ob3RMaXF1aWRhdGFibGUAAAAASAAAAAAAAAAKQ3VyZVBlcmlvZAAAAAAASQAAAAAAAAASV2l0aGRyYXdhbElsbGlxdWlkAAAAAABKAAAAAAAAAAxJbnZhbGlkVGVybXMAAABLAAAAAAAAAA9XYWxsZXROb3RMaW5rZWQAAAAATAAAAAAAAAAJSW5zb2x2ZW50AAAAAAAATQAAAAAAAAAKWmVyb1NoYXJlcwAAAAAATgAAAAAAAAAHRHVzdEJpZAAAAABP", "AAAAAQAAAAAAAAAAAAAAClZhdWx0U3RhdGUAAAAAAAsAAAAAAAAADGFjdGl2ZV9sb2FucwAAAAQAAAAAAAAAEWludGVyZXN0X3JlY2VpdmVkAAAAAAAACwAAAAAAAAALanVuaW9yX2Nhc2gAAAAACwAAAAAAAAALanVuaW9yX2xvc3MAAAAACwAAAAAAAAAPanVuaW9yX3Jlc2VydmVkAAAAAAsAAAAAAAAADWp1bmlvcl9zaGFyZXMAAAAAAAALAAAAAAAAABFwcmVtaXVtc19yZWNlaXZlZAAAAAAAAAsAAAAAAAAAC3Nlbmlvcl9jYXNoAAAAAAsAAAAAAAAAC3Nlbmlvcl9sb3NzAAAAAAsAAAAAAAAAEXNlbmlvcl9yZWNlaXZhYmxlAAAAAAAACwAAAAAAAAANc2VuaW9yX3NoYXJlcwAAAAAAAAs=", "AAAAAQAAAEZXaGF0IGEgdmF1bHQgcmVwb3J0cyBiYWNrIGFmdGVyIGEgc2FsZSwgZm9yIHRoZSBjb250cm9sbGVyIGFuZCBldmVudHMuAAAAAAAAAAAAC1NhbGVPdXRjb21lAAAAAAYAAAAAAAAADWp1bmlvcl9wYXlvdXQAAAAAAAALAAAAAAAAABJyZWNvdmVyZWRfaW50ZXJlc3QAAAAAAAsAAAAAAAAAE3JlY292ZXJlZF9wcmluY2lwYWwAAAAACwAAAAAAAAALc2VuaW9yX2xvc3MAAAAACwAAADVQcmluY2lwYWwgc3RpbGwgb3dlZDogc2VuaW9yIGxvc3MgcGx1cyBqdW5pb3IgcGF5b3V0LgAAAAAAAAlzaG9ydGZhbGwAAAAAAAALAAAAAAAAAAdzdXJwbHVzAAAAAAs="]),
      options
    );
  }

   static deploy<T = Client>(args: { admin: string | Address; asset: string | Address }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    admin : this.txFromJson<Result<string, V3Error>>,  asset : this.txFromJson<Result<string, V3Error>>,  market : this.txFromJson<Result<string, V3Error>>,  redeem : this.txFromJson<Result<bigint, V3Error>>,  deposit : this.txFromJson<Result<bigint, V3Error>>,  fund_loan : this.txFromJson<Result<null, V3Error>>,  get_state : this.txFromJson<VaultState>,  extend_ttl : this.txFromJson<void>,  set_market : this.txFromJson<Result<null, V3Error>>,  get_funding : this.txFromJson<Result<Funding, V3Error>>,  quarantined : this.txFromJson<Result<bigint, V3Error>>,  settle_sale : this.txFromJson<Result<SaleOutcome, V3Error>>,  get_position : this.txFromJson<bigint>,  claim_surplus : this.txFromJson<Result<bigint, V3Error>>,  preview_redeem : this.txFromJson<Result<bigint, V3Error>>,  preview_deposit : this.txFromJson<Result<bigint, V3Error>>,  receive_recovery : this.txFromJson<Result<bigint, V3Error>>,  claimable_surplus : this.txFromJson<bigint>,  receive_repayment : this.txFromJson<Result<null, V3Error>>,  extend_funding_ttl : this.txFromJson<void>,  extend_position_ttl : this.txFromJson<void>,  set_deposits_paused : this.txFromJson<Result<null, V3Error>>,  extend_claimable_ttl : this.txFromJson<void>
  };

  /** @deprecated Use fromJson instead. */
  public readonly fromJSON = this.fromJson;

}
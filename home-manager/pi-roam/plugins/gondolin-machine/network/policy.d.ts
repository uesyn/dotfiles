import type { NetworkPolicy as ContractPolicy } from '../contract.ts';
export type NetworkPolicy = ContractPolicy;
export type Decision = { action: 'allow' | 'deny'; reason: 'rule' | 'default' | 'invalid-request'; ruleIndex?: number };
export type CompiledPolicy = { readonly __compiledNetworkPolicy: unique symbol };
export const POLICY_LIMITS: Readonly<{rules:number; depth:number; children:number; nodes:number; value:number; name:number}>;
export class PolicyError extends Error {
  readonly code: 'invalidHost' | 'hostPort' | 'wildcardChars' | 'badWildcard' | 'unknownField' | 'invalidField' | 'badPort' | 'missingValue' | 'domainRequired' | 'invalidPath' | 'badMethod' | 'badProtocol' | 'badPolicy' | 'badConditions' | 'badGroup' | 'badRule';
}
export function validatePolicy(policy: unknown): void;
export function compilePolicy(policy: unknown): CompiledPolicy;
export function evaluatePolicy(compiled: CompiledPolicy, request: {url:string; method:string}): Decision;

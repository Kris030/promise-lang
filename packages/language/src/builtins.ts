import builtinFunctions from '../src/builtins.promiselang';

export type BuiltinSizeTypeNames = typeof builtinSizeTypeNames[number];
export const builtinSizeTypeNames = [
    'usize',
    'isize',
] as const;

export type BuiltinFloatTypeNames = typeof builtinFloatTypeNames[number];
export const builtinFloatTypeNames = [
    'f32',
    'f64',
] as const;

export type BuiltinUnsignedIntegerTypeNames = typeof builtinUnsignedIntegerTypeNames[number];
export const builtinUnsignedIntegerTypeNames = [
    'u8',
    'u16',
    'u32',
    'u64',
    'u128',
] as const;

export type BuiltinSignedIntegerTypeNames = typeof builtinSignedIntegerTypeNames[number];
export const builtinSignedIntegerTypeNames = [
    'i8',
    'i16',
    'i32',
    'i64',
    'i128',
] as const;

export type BuiltinIntegerTypeNames = typeof builtinIntegerTypeNames[number];
export const builtinIntegerTypeNames = [
    ...builtinUnsignedIntegerTypeNames,
    ...builtinSignedIntegerTypeNames,
    ...builtinSizeTypeNames,
] as const;

export type BuiltinTypeNames = typeof builtinTypeNames[number];
export const builtinTypeNames = [
    'unit',
    'bool',
    'char',
    ...builtinIntegerTypeNames,
    ...builtinFloatTypeNames,
] as const;

const builtinTypes = builtinTypeNames.map(t => `struct ${t};`).join('\n');

export const builtinSource = `
${builtinTypes}
${builtinFunctions}`;

export type BuiltinNumericTypeNames = typeof builtinNumericTypeNames[number];
export const builtinNumericTypeNames = [
    ...builtinIntegerTypeNames,
    ...builtinFloatTypeNames,
] as const;

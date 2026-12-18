// @myvocab/core: pure domain logic with zero runtime dependencies (PRD §10.3, §10.4).
export * from './lang/languages';
export * from './lang/card-labels';

export * from './text/normalize';
export * from './text/script';
export * from './text/emphasis';
export * from './text/hint-term';

export * from './term/types';
export * from './term/limits';
export * from './term/identity';
export * from './term/validate';
export * from './term/meaning-order';
export * from './term/meaning-checks';

export * from './card/types';
export * from './card/strategies';
export * from './card/build-card';
export * from './card/stored-card';
export * from './card/same-translation';

export * from './derived/derived';

export * from './practice/random';
export * from './practice/round-order';
export * from './practice/reducer';

export * from './setup/defaults';
export * from './setup/directions';

export * from './csv/rfc4180';
export * from './csv/columns';
export * from './csv/parse-rows';
export * from './csv/merge-planner';
export * from './csv/serialize-terms';

export * from './usage/meters';
export * from './storage/storage';

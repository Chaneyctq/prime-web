import { AuthStorage, ModelRegistry, getAgentDir } from "prime-agent";

type PrimeModelsGlobal = typeof globalThis & {
  __primeWebAuthStorage?: AuthStorage;
  __primeWebModelRegistry?: ModelRegistry;
};
const globals = globalThis as PrimeModelsGlobal;

export function getPrimeAuthStorage(): AuthStorage {
  globals.__primeWebAuthStorage ??= AuthStorage.create(`${getAgentDir()}/auth.json`);
  return globals.__primeWebAuthStorage;
}

export function getPrimeModelRegistry(): ModelRegistry {
  globals.__primeWebModelRegistry ??= ModelRegistry.create(getPrimeAuthStorage(), `${getAgentDir()}/models.json`);
  return globals.__primeWebModelRegistry;
}

export function refreshPrimeModels(): ModelRegistry {
  const auth = getPrimeAuthStorage();
  auth.reload();
  const registry = getPrimeModelRegistry();
  registry.refresh();
  return registry;
}

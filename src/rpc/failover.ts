export function withFailover<T extends object>(primary: T, standby: T): T {
  return new Proxy(primary, {
    get(target, property, receiver) {
      const primaryValue = Reflect.get(target, property, receiver);
      if (typeof primaryValue !== "function") return primaryValue;
      return (...args: unknown[]) => {
        const result = Reflect.apply(primaryValue, target, args);
        if (result instanceof Promise) {
          return result.catch((error: unknown) => {
            const standbyValue = Reflect.get(standby, property, standby);
            if (typeof standbyValue !== "function") throw error;
            return Reflect.apply(standbyValue, standby, args);
          });
        }
        return result;
      };
    },
  });
}

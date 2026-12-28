/**
 * Two JavaScript methods that Android web views before Chrome 92/93 do not have. Without them the manifesto, the feed
 * and a point page failed as a whole (Sentry JAVASCRIPT-REACT-4J, 4K, 4M: web views 90 and 91). Libraries call them too
 * (marked), so they are added once here instead of being avoided in our code. Browsers that have them are left alone.
 */
export function addOldBrowserMethods(
  arrayProto: object = Array.prototype,
  stringProto: object = String.prototype,
  objectCtor: object = Object,
): void {
  const add = (target: object, name: string, value: unknown) => {
    if (typeof (target as Record<string, unknown>)[name] === 'function') return;
    // not enumerable, like the built-in: a for...in over an array must not list it
    Object.defineProperty(target, name, { value, writable: true, configurable: true, enumerable: false });
  };
  function at(this: ArrayLike<unknown>, index?: number) {
    const i = Math.trunc(Number(index)) || 0;
    const k = i < 0 ? this.length + i : i;
    return k < 0 ? undefined : this[k];
  }
  add(arrayProto, 'at', at);
  add(stringProto, 'at', at);
  add(objectCtor, 'hasOwn', (o: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(o, key));
}

addOldBrowserMethods();

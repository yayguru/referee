export default { env: {}, browser: true, version: "" , cwd: () => "/" , nextTick: (f,...a)=>queueMicrotask(()=>f(...a)) };

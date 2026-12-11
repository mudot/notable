(function (global) {
  "use strict";
  if (global.NotableTasks) return;
  var pending = new Map();
  var sequence = 0;
  var CHANNEL = "notable-tasks-sdk";
  var pluginToken = new URL(global.location.href).searchParams.get("pluginToken");

  global.addEventListener("message", function (event) {
    if (event.source !== global.parent || !event.data || event.data.channel !== CHANNEL || event.data.type !== "RESPONSE" || typeof event.data.id !== "string" || !pluginToken || event.data.pluginToken !== pluginToken) return;
    var request = pending.get(event.data.id);
    if (!request) return;
    global.clearTimeout(request.timer);
    pending.delete(event.data.id);
    if (event.data.error) request.reject(new Error(String(event.data.error)));
    else request.resolve(event.data.result);
  });

  function request(action, payload) {
    if (!global.parent || global.parent === global) return Promise.reject(new Error("NotableTasks só funciona dentro do iframe do Notable Tasks."));
    if (!pluginToken) return Promise.reject(new Error("Token do plugin ausente na URL do iframe."));
    var id = String(Date.now()) + "-" + (++sequence) + "-" + Math.random().toString(36).slice(2);
    return new Promise(function (resolve, reject) {
      var timer = global.setTimeout(function () {
        pending.delete(id);
        reject(new Error("Tempo esgotado. Verifique se o seu plugin está hospedado em um domínio que permite iframes (como Vercel, Netlify ou JSFiddle). O CodePen pode bloquear a comunicação por usar iframes aninhados."));
      }, 3000);
      pending.set(id, { resolve: resolve, reject: reject, timer: timer });
      try {
        global.parent.postMessage({ channel: CHANNEL, type: "REQUEST", id: id, action: action, payload: payload, pluginToken: pluginToken }, "*");
      } catch (error) {
        global.clearTimeout(timer);
        pending.delete(id);
        reject(error instanceof Error ? error : new Error("Não foi possível enviar a solicitação ao Notable Tasks."));
      }
    });
  }

  global.NotableTasks = Object.freeze({
    getTasks: function () { return request("GET_TASKS"); },
    createTask: function (task) { return request("CREATE_TASK", task); },
    getUser: function () { return request("GET_USER"); }
  });
})(window);

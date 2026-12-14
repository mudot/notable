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
      var timeout = action === "PROCESS_OCIOSITY_REPORT" ? 180000 : 30000;
      var timer = global.setTimeout(function () {
        pending.delete(id);
        reject(new Error("Tempo esgotado. Verifique se o seu plugin está hospedado em um domínio que permite iframes (como Vercel, Netlify ou JSFiddle). O CodePen pode bloquear a comunicação por usar iframes aninhados."));
      }, timeout);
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
    getUser: function () { return request("GET_USER"); },
    getOciosityReports: function () { return request("GET_OCIOSITY_REPORTS"); },
    downloadOciosityReport: function (reportId) { return request("DOWNLOAD_OCIOSITY_REPORT", { reportId: reportId }); },
    renameOciosityReport: function (reportId, newFilename) { return request("RENAME_OCIOSITY_REPORT", { reportId: reportId, newFilename: newFilename }); },
    deleteOciosityReport: function (reportId) { return request("DELETE_OCIOSITY_REPORT", { reportId: reportId }); },
    processOciosityReport: function (file) {
      if (!(file instanceof File)) return Promise.reject(new Error("Selecione um ficheiro XLSX."));
      if (file.size > 20 * 1024 * 1024) return Promise.reject(new Error("O ficheiro pode ter no máximo 20 MB."));
      return file.arrayBuffer().then(function (buffer) {
        return request("PROCESS_OCIOSITY_REPORT", { buffer: buffer, fileName: file.name });
      });
    }
  });
})(window);

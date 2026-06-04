"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __commonJS = (cb, mod) => function __require() {
  return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// node_modules/tunnel/lib/tunnel.js
var require_tunnel = __commonJS({
  "node_modules/tunnel/lib/tunnel.js"(exports2) {
    "use strict";
    var net = require("net");
    var tls = require("tls");
    var http = require("http");
    var https = require("https");
    var events = require("events");
    var assert = require("assert");
    var util = require("util");
    exports2.httpOverHttp = httpOverHttp2;
    exports2.httpsOverHttp = httpsOverHttp2;
    exports2.httpOverHttps = httpOverHttps2;
    exports2.httpsOverHttps = httpsOverHttps2;
    function httpOverHttp2(options) {
      var agent = new TunnelingAgent(options);
      agent.request = http.request;
      return agent;
    }
    function httpsOverHttp2(options) {
      var agent = new TunnelingAgent(options);
      agent.request = http.request;
      agent.createSocket = createSecureSocket;
      agent.defaultPort = 443;
      return agent;
    }
    function httpOverHttps2(options) {
      var agent = new TunnelingAgent(options);
      agent.request = https.request;
      return agent;
    }
    function httpsOverHttps2(options) {
      var agent = new TunnelingAgent(options);
      agent.request = https.request;
      agent.createSocket = createSecureSocket;
      agent.defaultPort = 443;
      return agent;
    }
    function TunnelingAgent(options) {
      var self = this;
      self.options = options || {};
      self.proxyOptions = self.options.proxy || {};
      self.maxSockets = self.options.maxSockets || http.Agent.defaultMaxSockets;
      self.requests = [];
      self.sockets = [];
      self.on("free", function onFree(socket, host, port, localAddress) {
        var options2 = toOptions(host, port, localAddress);
        for (var i = 0, len = self.requests.length; i < len; ++i) {
          var pending = self.requests[i];
          if (pending.host === options2.host && pending.port === options2.port) {
            self.requests.splice(i, 1);
            pending.request.onSocket(socket);
            return;
          }
        }
        socket.destroy();
        self.removeSocket(socket);
      });
    }
    util.inherits(TunnelingAgent, events.EventEmitter);
    TunnelingAgent.prototype.addRequest = function addRequest(req, host, port, localAddress) {
      var self = this;
      var options = mergeOptions({ request: req }, self.options, toOptions(host, port, localAddress));
      if (self.sockets.length >= this.maxSockets) {
        self.requests.push(options);
        return;
      }
      self.createSocket(options, function(socket) {
        socket.on("free", onFree);
        socket.on("close", onCloseOrRemove);
        socket.on("agentRemove", onCloseOrRemove);
        req.onSocket(socket);
        function onFree() {
          self.emit("free", socket, options);
        }
        function onCloseOrRemove(err) {
          self.removeSocket(socket);
          socket.removeListener("free", onFree);
          socket.removeListener("close", onCloseOrRemove);
          socket.removeListener("agentRemove", onCloseOrRemove);
        }
      });
    };
    TunnelingAgent.prototype.createSocket = function createSocket(options, cb) {
      var self = this;
      var placeholder = {};
      self.sockets.push(placeholder);
      var connectOptions = mergeOptions({}, self.proxyOptions, {
        method: "CONNECT",
        path: options.host + ":" + options.port,
        agent: false,
        headers: {
          host: options.host + ":" + options.port
        }
      });
      if (options.localAddress) {
        connectOptions.localAddress = options.localAddress;
      }
      if (connectOptions.proxyAuth) {
        connectOptions.headers = connectOptions.headers || {};
        connectOptions.headers["Proxy-Authorization"] = "Basic " + new Buffer(connectOptions.proxyAuth).toString("base64");
      }
      debug2("making CONNECT request");
      var connectReq = self.request(connectOptions);
      connectReq.useChunkedEncodingByDefault = false;
      connectReq.once("response", onResponse);
      connectReq.once("upgrade", onUpgrade);
      connectReq.once("connect", onConnect);
      connectReq.once("error", onError);
      connectReq.end();
      function onResponse(res) {
        res.upgrade = true;
      }
      function onUpgrade(res, socket, head) {
        process.nextTick(function() {
          onConnect(res, socket, head);
        });
      }
      function onConnect(res, socket, head) {
        connectReq.removeAllListeners();
        socket.removeAllListeners();
        if (res.statusCode !== 200) {
          debug2(
            "tunneling socket could not be established, statusCode=%d",
            res.statusCode
          );
          socket.destroy();
          var error2 = new Error("tunneling socket could not be established, statusCode=" + res.statusCode);
          error2.code = "ECONNRESET";
          options.request.emit("error", error2);
          self.removeSocket(placeholder);
          return;
        }
        if (head.length > 0) {
          debug2("got illegal response body from proxy");
          socket.destroy();
          var error2 = new Error("got illegal response body from proxy");
          error2.code = "ECONNRESET";
          options.request.emit("error", error2);
          self.removeSocket(placeholder);
          return;
        }
        debug2("tunneling connection has established");
        self.sockets[self.sockets.indexOf(placeholder)] = socket;
        return cb(socket);
      }
      function onError(cause) {
        connectReq.removeAllListeners();
        debug2(
          "tunneling socket could not be established, cause=%s\n",
          cause.message,
          cause.stack
        );
        var error2 = new Error("tunneling socket could not be established, cause=" + cause.message);
        error2.code = "ECONNRESET";
        options.request.emit("error", error2);
        self.removeSocket(placeholder);
      }
    };
    TunnelingAgent.prototype.removeSocket = function removeSocket(socket) {
      var pos = this.sockets.indexOf(socket);
      if (pos === -1) {
        return;
      }
      this.sockets.splice(pos, 1);
      var pending = this.requests.shift();
      if (pending) {
        this.createSocket(pending, function(socket2) {
          pending.request.onSocket(socket2);
        });
      }
    };
    function createSecureSocket(options, cb) {
      var self = this;
      TunnelingAgent.prototype.createSocket.call(self, options, function(socket) {
        var hostHeader = options.request.getHeader("host");
        var tlsOptions = mergeOptions({}, self.options, {
          socket,
          servername: hostHeader ? hostHeader.replace(/:.*$/, "") : options.host
        });
        var secureSocket = tls.connect(0, tlsOptions);
        self.sockets[self.sockets.indexOf(socket)] = secureSocket;
        cb(secureSocket);
      });
    }
    function toOptions(host, port, localAddress) {
      if (typeof host === "string") {
        return {
          host,
          port,
          localAddress
        };
      }
      return host;
    }
    function mergeOptions(target) {
      for (var i = 1, len = arguments.length; i < len; ++i) {
        var overrides = arguments[i];
        if (typeof overrides === "object") {
          var keys = Object.keys(overrides);
          for (var j = 0, keyLen = keys.length; j < keyLen; ++j) {
            var k = keys[j];
            if (overrides[k] !== void 0) {
              target[k] = overrides[k];
            }
          }
        }
      }
      return target;
    }
    var debug2;
    if (process.env.NODE_DEBUG && /\btunnel\b/.test(process.env.NODE_DEBUG)) {
      debug2 = function() {
        var args = Array.prototype.slice.call(arguments);
        if (typeof args[0] === "string") {
          args[0] = "TUNNEL: " + args[0];
        } else {
          args.unshift("TUNNEL:");
        }
        console.error.apply(console, args);
      };
    } else {
      debug2 = function() {
      };
    }
    exports2.debug = debug2;
  }
});

// node_modules/tunnel/index.js
var require_tunnel2 = __commonJS({
  "node_modules/tunnel/index.js"(exports2, module2) {
    module2.exports = require_tunnel();
  }
});

// node_modules/undici/index.js
var require_undici = __commonJS({
  "node_modules/undici/index.js"(exports2, module2) {
    module2.exports = {};
  }
});

// src/main.ts
var main_exports = {};
__export(main_exports, {
  main: () => main,
  post: () => post
});
module.exports = __toCommonJS(main_exports);

// node_modules/@actions/core/lib/command.js
var os = __toESM(require("os"), 1);

// node_modules/@actions/core/lib/utils.js
function toCommandValue(input) {
  if (input === null || input === void 0) {
    return "";
  } else if (typeof input === "string" || input instanceof String) {
    return input;
  }
  return JSON.stringify(input);
}
function toCommandProperties(annotationProperties) {
  if (!Object.keys(annotationProperties).length) {
    return {};
  }
  return {
    title: annotationProperties.title,
    file: annotationProperties.file,
    line: annotationProperties.startLine,
    endLine: annotationProperties.endLine,
    col: annotationProperties.startColumn,
    endColumn: annotationProperties.endColumn
  };
}

// node_modules/@actions/core/lib/command.js
function issueCommand(command, properties, message) {
  const cmd = new Command(command, properties, message);
  process.stdout.write(cmd.toString() + os.EOL);
}
var CMD_STRING = "::";
var Command = class {
  constructor(command, properties, message) {
    if (!command) {
      command = "missing.command";
    }
    this.command = command;
    this.properties = properties;
    this.message = message;
  }
  toString() {
    let cmdStr = CMD_STRING + this.command;
    if (this.properties && Object.keys(this.properties).length > 0) {
      cmdStr += " ";
      let first = true;
      for (const key in this.properties) {
        if (this.properties.hasOwnProperty(key)) {
          const val = this.properties[key];
          if (val) {
            if (first) {
              first = false;
            } else {
              cmdStr += ",";
            }
            cmdStr += `${key}=${escapeProperty(val)}`;
          }
        }
      }
    }
    cmdStr += `${CMD_STRING}${escapeData(this.message)}`;
    return cmdStr;
  }
};
function escapeData(s) {
  return toCommandValue(s).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}
function escapeProperty(s) {
  return toCommandValue(s).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A").replace(/:/g, "%3A").replace(/,/g, "%2C");
}

// node_modules/@actions/core/lib/file-command.js
var crypto = __toESM(require("crypto"), 1);
var fs = __toESM(require("fs"), 1);
var os2 = __toESM(require("os"), 1);
function issueFileCommand(command, message) {
  const filePath = process.env[`GITHUB_${command}`];
  if (!filePath) {
    throw new Error(`Unable to find environment variable for file command ${command}`);
  }
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing file at path: ${filePath}`);
  }
  fs.appendFileSync(filePath, `${toCommandValue(message)}${os2.EOL}`, {
    encoding: "utf8"
  });
}
function prepareKeyValueMessage(key, value) {
  const delimiter = `ghadelimiter_${crypto.randomUUID()}`;
  const convertedValue = toCommandValue(value);
  if (key.includes(delimiter)) {
    throw new Error(`Unexpected input: name should not contain the delimiter "${delimiter}"`);
  }
  if (convertedValue.includes(delimiter)) {
    throw new Error(`Unexpected input: value should not contain the delimiter "${delimiter}"`);
  }
  return `${key}<<${delimiter}${os2.EOL}${convertedValue}${os2.EOL}${delimiter}`;
}

// node_modules/@actions/core/lib/core.js
var os4 = __toESM(require("os"), 1);

// node_modules/@actions/http-client/lib/index.js
var tunnel = __toESM(require_tunnel2(), 1);
var import_undici = __toESM(require_undici(), 1);
var HttpCodes;
(function(HttpCodes2) {
  HttpCodes2[HttpCodes2["OK"] = 200] = "OK";
  HttpCodes2[HttpCodes2["MultipleChoices"] = 300] = "MultipleChoices";
  HttpCodes2[HttpCodes2["MovedPermanently"] = 301] = "MovedPermanently";
  HttpCodes2[HttpCodes2["ResourceMoved"] = 302] = "ResourceMoved";
  HttpCodes2[HttpCodes2["SeeOther"] = 303] = "SeeOther";
  HttpCodes2[HttpCodes2["NotModified"] = 304] = "NotModified";
  HttpCodes2[HttpCodes2["UseProxy"] = 305] = "UseProxy";
  HttpCodes2[HttpCodes2["SwitchProxy"] = 306] = "SwitchProxy";
  HttpCodes2[HttpCodes2["TemporaryRedirect"] = 307] = "TemporaryRedirect";
  HttpCodes2[HttpCodes2["PermanentRedirect"] = 308] = "PermanentRedirect";
  HttpCodes2[HttpCodes2["BadRequest"] = 400] = "BadRequest";
  HttpCodes2[HttpCodes2["Unauthorized"] = 401] = "Unauthorized";
  HttpCodes2[HttpCodes2["PaymentRequired"] = 402] = "PaymentRequired";
  HttpCodes2[HttpCodes2["Forbidden"] = 403] = "Forbidden";
  HttpCodes2[HttpCodes2["NotFound"] = 404] = "NotFound";
  HttpCodes2[HttpCodes2["MethodNotAllowed"] = 405] = "MethodNotAllowed";
  HttpCodes2[HttpCodes2["NotAcceptable"] = 406] = "NotAcceptable";
  HttpCodes2[HttpCodes2["ProxyAuthenticationRequired"] = 407] = "ProxyAuthenticationRequired";
  HttpCodes2[HttpCodes2["RequestTimeout"] = 408] = "RequestTimeout";
  HttpCodes2[HttpCodes2["Conflict"] = 409] = "Conflict";
  HttpCodes2[HttpCodes2["Gone"] = 410] = "Gone";
  HttpCodes2[HttpCodes2["TooManyRequests"] = 429] = "TooManyRequests";
  HttpCodes2[HttpCodes2["InternalServerError"] = 500] = "InternalServerError";
  HttpCodes2[HttpCodes2["NotImplemented"] = 501] = "NotImplemented";
  HttpCodes2[HttpCodes2["BadGateway"] = 502] = "BadGateway";
  HttpCodes2[HttpCodes2["ServiceUnavailable"] = 503] = "ServiceUnavailable";
  HttpCodes2[HttpCodes2["GatewayTimeout"] = 504] = "GatewayTimeout";
})(HttpCodes || (HttpCodes = {}));
var Headers;
(function(Headers2) {
  Headers2["Accept"] = "accept";
  Headers2["ContentType"] = "content-type";
})(Headers || (Headers = {}));
var MediaTypes;
(function(MediaTypes2) {
  MediaTypes2["ApplicationJson"] = "application/json";
})(MediaTypes || (MediaTypes = {}));
var HttpRedirectCodes = [
  HttpCodes.MovedPermanently,
  HttpCodes.ResourceMoved,
  HttpCodes.SeeOther,
  HttpCodes.TemporaryRedirect,
  HttpCodes.PermanentRedirect
];
var HttpResponseRetryCodes = [
  HttpCodes.BadGateway,
  HttpCodes.ServiceUnavailable,
  HttpCodes.GatewayTimeout
];

// node_modules/@actions/core/lib/summary.js
var import_os = require("os");
var import_fs = require("fs");
var __awaiter = function(thisArg, _arguments, P, generator) {
  function adopt(value) {
    return value instanceof P ? value : new P(function(resolve) {
      resolve(value);
    });
  }
  return new (P || (P = Promise))(function(resolve, reject) {
    function fulfilled(value) {
      try {
        step(generator.next(value));
      } catch (e) {
        reject(e);
      }
    }
    function rejected(value) {
      try {
        step(generator["throw"](value));
      } catch (e) {
        reject(e);
      }
    }
    function step(result) {
      result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected);
    }
    step((generator = generator.apply(thisArg, _arguments || [])).next());
  });
};
var { access, appendFile, writeFile } = import_fs.promises;
var SUMMARY_ENV_VAR = "GITHUB_STEP_SUMMARY";
var Summary = class {
  constructor() {
    this._buffer = "";
  }
  /**
   * Finds the summary file path from the environment, rejects if env var is not found or file does not exist
   * Also checks r/w permissions.
   *
   * @returns step summary file path
   */
  filePath() {
    return __awaiter(this, void 0, void 0, function* () {
      if (this._filePath) {
        return this._filePath;
      }
      const pathFromEnv = process.env[SUMMARY_ENV_VAR];
      if (!pathFromEnv) {
        throw new Error(`Unable to find environment variable for $${SUMMARY_ENV_VAR}. Check if your runtime environment supports job summaries.`);
      }
      try {
        yield access(pathFromEnv, import_fs.constants.R_OK | import_fs.constants.W_OK);
      } catch (_a) {
        throw new Error(`Unable to access summary file: '${pathFromEnv}'. Check if the file has correct read/write permissions.`);
      }
      this._filePath = pathFromEnv;
      return this._filePath;
    });
  }
  /**
   * Wraps content in an HTML tag, adding any HTML attributes
   *
   * @param {string} tag HTML tag to wrap
   * @param {string | null} content content within the tag
   * @param {[attribute: string]: string} attrs key-value list of HTML attributes to add
   *
   * @returns {string} content wrapped in HTML element
   */
  wrap(tag, content, attrs = {}) {
    const htmlAttrs = Object.entries(attrs).map(([key, value]) => ` ${key}="${value}"`).join("");
    if (!content) {
      return `<${tag}${htmlAttrs}>`;
    }
    return `<${tag}${htmlAttrs}>${content}</${tag}>`;
  }
  /**
   * Writes text in the buffer to the summary buffer file and empties buffer. Will append by default.
   *
   * @param {SummaryWriteOptions} [options] (optional) options for write operation
   *
   * @returns {Promise<Summary>} summary instance
   */
  write(options) {
    return __awaiter(this, void 0, void 0, function* () {
      const overwrite = !!(options === null || options === void 0 ? void 0 : options.overwrite);
      const filePath = yield this.filePath();
      const writeFunc = overwrite ? writeFile : appendFile;
      yield writeFunc(filePath, this._buffer, { encoding: "utf8" });
      return this.emptyBuffer();
    });
  }
  /**
   * Clears the summary buffer and wipes the summary file
   *
   * @returns {Summary} summary instance
   */
  clear() {
    return __awaiter(this, void 0, void 0, function* () {
      return this.emptyBuffer().write({ overwrite: true });
    });
  }
  /**
   * Returns the current summary buffer as a string
   *
   * @returns {string} string of summary buffer
   */
  stringify() {
    return this._buffer;
  }
  /**
   * If the summary buffer is empty
   *
   * @returns {boolen} true if the buffer is empty
   */
  isEmptyBuffer() {
    return this._buffer.length === 0;
  }
  /**
   * Resets the summary buffer without writing to summary file
   *
   * @returns {Summary} summary instance
   */
  emptyBuffer() {
    this._buffer = "";
    return this;
  }
  /**
   * Adds raw text to the summary buffer
   *
   * @param {string} text content to add
   * @param {boolean} [addEOL=false] (optional) append an EOL to the raw text (default: false)
   *
   * @returns {Summary} summary instance
   */
  addRaw(text, addEOL = false) {
    this._buffer += text;
    return addEOL ? this.addEOL() : this;
  }
  /**
   * Adds the operating system-specific end-of-line marker to the buffer
   *
   * @returns {Summary} summary instance
   */
  addEOL() {
    return this.addRaw(import_os.EOL);
  }
  /**
   * Adds an HTML codeblock to the summary buffer
   *
   * @param {string} code content to render within fenced code block
   * @param {string} lang (optional) language to syntax highlight code
   *
   * @returns {Summary} summary instance
   */
  addCodeBlock(code, lang) {
    const attrs = Object.assign({}, lang && { lang });
    const element = this.wrap("pre", this.wrap("code", code), attrs);
    return this.addRaw(element).addEOL();
  }
  /**
   * Adds an HTML list to the summary buffer
   *
   * @param {string[]} items list of items to render
   * @param {boolean} [ordered=false] (optional) if the rendered list should be ordered or not (default: false)
   *
   * @returns {Summary} summary instance
   */
  addList(items, ordered = false) {
    const tag = ordered ? "ol" : "ul";
    const listItems = items.map((item) => this.wrap("li", item)).join("");
    const element = this.wrap(tag, listItems);
    return this.addRaw(element).addEOL();
  }
  /**
   * Adds an HTML table to the summary buffer
   *
   * @param {SummaryTableCell[]} rows table rows
   *
   * @returns {Summary} summary instance
   */
  addTable(rows) {
    const tableBody = rows.map((row) => {
      const cells = row.map((cell) => {
        if (typeof cell === "string") {
          return this.wrap("td", cell);
        }
        const { header, data, colspan, rowspan } = cell;
        const tag = header ? "th" : "td";
        const attrs = Object.assign(Object.assign({}, colspan && { colspan }), rowspan && { rowspan });
        return this.wrap(tag, data, attrs);
      }).join("");
      return this.wrap("tr", cells);
    }).join("");
    const element = this.wrap("table", tableBody);
    return this.addRaw(element).addEOL();
  }
  /**
   * Adds a collapsable HTML details element to the summary buffer
   *
   * @param {string} label text for the closed state
   * @param {string} content collapsable content
   *
   * @returns {Summary} summary instance
   */
  addDetails(label, content) {
    const element = this.wrap("details", this.wrap("summary", label) + content);
    return this.addRaw(element).addEOL();
  }
  /**
   * Adds an HTML image tag to the summary buffer
   *
   * @param {string} src path to the image you to embed
   * @param {string} alt text description of the image
   * @param {SummaryImageOptions} options (optional) addition image attributes
   *
   * @returns {Summary} summary instance
   */
  addImage(src, alt, options) {
    const { width, height } = options || {};
    const attrs = Object.assign(Object.assign({}, width && { width }), height && { height });
    const element = this.wrap("img", null, Object.assign({ src, alt }, attrs));
    return this.addRaw(element).addEOL();
  }
  /**
   * Adds an HTML section heading element
   *
   * @param {string} text heading text
   * @param {number | string} [level=1] (optional) the heading level, default: 1
   *
   * @returns {Summary} summary instance
   */
  addHeading(text, level) {
    const tag = `h${level}`;
    const allowedTag = ["h1", "h2", "h3", "h4", "h5", "h6"].includes(tag) ? tag : "h1";
    const element = this.wrap(allowedTag, text);
    return this.addRaw(element).addEOL();
  }
  /**
   * Adds an HTML thematic break (<hr>) to the summary buffer
   *
   * @returns {Summary} summary instance
   */
  addSeparator() {
    const element = this.wrap("hr", null);
    return this.addRaw(element).addEOL();
  }
  /**
   * Adds an HTML line break (<br>) to the summary buffer
   *
   * @returns {Summary} summary instance
   */
  addBreak() {
    const element = this.wrap("br", null);
    return this.addRaw(element).addEOL();
  }
  /**
   * Adds an HTML blockquote to the summary buffer
   *
   * @param {string} text quote text
   * @param {string} cite (optional) citation url
   *
   * @returns {Summary} summary instance
   */
  addQuote(text, cite) {
    const attrs = Object.assign({}, cite && { cite });
    const element = this.wrap("blockquote", text, attrs);
    return this.addRaw(element).addEOL();
  }
  /**
   * Adds an HTML anchor tag to the summary buffer
   *
   * @param {string} text link text/content
   * @param {string} href hyperlink
   *
   * @returns {Summary} summary instance
   */
  addLink(text, href) {
    const element = this.wrap("a", text, { href });
    return this.addRaw(element).addEOL();
  }
};
var _summary = new Summary();

// node_modules/@actions/core/lib/platform.js
var import_os2 = __toESM(require("os"), 1);

// node_modules/@actions/io/lib/io-util.js
var fs2 = __toESM(require("fs"), 1);
var { chmod, copyFile, lstat, mkdir, open, readdir, rename, rm, rmdir, stat, symlink, unlink } = fs2.promises;
var IS_WINDOWS = process.platform === "win32";
var READONLY = fs2.constants.O_RDONLY;

// node_modules/@actions/exec/lib/toolrunner.js
var IS_WINDOWS2 = process.platform === "win32";

// node_modules/@actions/core/lib/platform.js
var platform = import_os2.default.platform();
var arch = import_os2.default.arch();

// node_modules/@actions/core/lib/core.js
var ExitCode;
(function(ExitCode2) {
  ExitCode2[ExitCode2["Success"] = 0] = "Success";
  ExitCode2[ExitCode2["Failure"] = 1] = "Failure";
})(ExitCode || (ExitCode = {}));
function setSecret(secret) {
  issueCommand("add-mask", {}, secret);
}
function getInput(name, options) {
  const val = process.env[`INPUT_${name.replace(/ /g, "_").toUpperCase()}`] || "";
  if (options && options.required && !val) {
    throw new Error(`Input required and not supplied: ${name}`);
  }
  if (options && options.trimWhitespace === false) {
    return val;
  }
  return val.trim();
}
function getBooleanInput(name, options) {
  const trueValue = ["true", "True", "TRUE"];
  const falseValue = ["false", "False", "FALSE"];
  const val = getInput(name, options);
  if (trueValue.includes(val))
    return true;
  if (falseValue.includes(val))
    return false;
  throw new TypeError(`Input does not meet YAML 1.2 "Core Schema" specification: ${name}
Support boolean input list: \`true | True | TRUE | false | False | FALSE\``);
}
function setOutput(name, value) {
  const filePath = process.env["GITHUB_OUTPUT"] || "";
  if (filePath) {
    return issueFileCommand("OUTPUT", prepareKeyValueMessage(name, value));
  }
  process.stdout.write(os4.EOL);
  issueCommand("set-output", { name }, toCommandValue(value));
}
function setFailed(message) {
  process.exitCode = ExitCode.Failure;
  error(message);
}
function error(message, properties = {}) {
  issueCommand("error", toCommandProperties(properties), message instanceof Error ? message.toString() : message);
}
function warning(message, properties = {}) {
  issueCommand("warning", toCommandProperties(properties), message instanceof Error ? message.toString() : message);
}
function info(message) {
  process.stdout.write(message + os4.EOL);
}
function saveState(name, value) {
  const filePath = process.env["GITHUB_STATE"] || "";
  if (filePath) {
    return issueFileCommand("STATE", prepareKeyValueMessage(name, value));
  }
  issueCommand("save-state", { name }, toCommandValue(value));
}
function getState(name) {
  return process.env[`STATE_${name}`] || "";
}

// src/api.ts
var defaultRefreshWindowMs = 5 * 60 * 1e3;
var defaultGitHubApiUrl = "https://api.github.com";
var transientRetryCount = 3;
var GitHubRequestError = class extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
  status;
};
function assertValue(value, message) {
  if (!value) {
    throw new Error(message);
  }
  return value;
}
function base64url(value) {
  return Buffer.from(value).toString("base64url");
}
async function sleep(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}
function isRetryableError(error2) {
  return error2 instanceof GitHubRequestError ? error2.status >= 500 : error2 instanceof TypeError;
}
async function retryTransient(operation) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation();
    } catch (error2) {
      if (attempt >= transientRetryCount || !isRetryableError(error2)) {
        throw error2;
      }
      await sleep(2 ** attempt * 1e3);
    }
  }
}
function splitRepositoryNames(repositories) {
  if (Array.isArray(repositories)) {
    return repositories.map((repo) => `${repo}`.trim()).filter(Boolean);
  }
  if (typeof repositories === "string") {
    return repositories.split(/[,\n]/).map((repo) => repo.trim()).filter(Boolean);
  }
  return [];
}
function stableObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).sort(([left], [right]) => left.localeCompare(right)).map(([key, entry]) => [key, stableObject(entry)])
  );
}
function githubHeaders(token, json = false) {
  return {
    "Accept": "application/vnd.github+json",
    "Authorization": `Bearer ${token}`,
    ...json ? { "Content-Type": "application/json" } : {},
    "X-GitHub-Api-Version": "2022-11-28"
  };
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function requiredIntegerProperty(value, property, failureMessage) {
  const propertyValue = isRecord(value) ? value[property] : void 0;
  if (typeof propertyValue !== "number" || !Number.isInteger(propertyValue)) {
    throw new Error(failureMessage);
  }
  return propertyValue;
}
function requiredStringProperty(value, property, failureMessage) {
  const propertyValue = isRecord(value) ? value[property] : void 0;
  if (typeof propertyValue !== "string" || !propertyValue) {
    throw new Error(failureMessage);
  }
  return propertyValue;
}
function validatePermissionName(key) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
    throw new Error(`Invalid permission name: ${key}`);
  }
}
function validatePermissionLevel(key, level) {
  if (level !== "read" && level !== "write" && level !== "admin") {
    throw new Error(`Invalid permission level for ${key}: ${level}`);
  }
  return level;
}
function validatePermissions(value) {
  if (value === void 0) {
    return void 0;
  }
  if (!isRecord(value)) {
    throw new Error("permissions must be an object");
  }
  const permissions = {};
  for (const [key, level] of Object.entries(value)) {
    validatePermissionName(key);
    permissions[key] = validatePermissionLevel(key, level);
  }
  return Object.keys(permissions).length === 0 ? void 0 : permissions;
}
async function requestJson(url, init, failureMessage) {
  const response = await fetch(url, init);
  const body = await response.text();
  if (!response.ok) {
    throw new GitHubRequestError(
      `${failureMessage}: ${response.status} ${response.statusText}: ${body}`,
      response.status
    );
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new Error(`${failureMessage}: GitHub returned invalid JSON`);
  }
}
async function requestNoContent(url, init, failureMessage) {
  const response = await fetch(url, init);
  if (!response.ok) {
    const body = await response.text();
    throw new GitHubRequestError(
      `${failureMessage}: ${response.status} ${response.statusText}: ${body}`,
      response.status
    );
  }
}
function parseRepositoryInput(input) {
  const parts = input.split("/");
  if (parts.length === 1 && parts[0]) {
    return { input, name: parts[0] };
  }
  if (parts.length === 2 && parts[0] && parts[1]) {
    return { input, owner: parts[0], name: parts[1] };
  }
  throw new Error(`Invalid repository '${input}'. Expected 'repository' or 'owner/repository'.`);
}
function normalizeRepositoryTarget(owner, repositories, defaultOwner) {
  const parsedRepositories = repositories.map(parseRepositoryInput);
  const repositoryOwner = parsedRepositories.find((repository) => repository.owner)?.owner;
  const parsedOwner = owner || defaultOwner || repositoryOwner;
  if (!parsedOwner) {
    throw new Error("owner is required when repositories are provided");
  }
  const mismatchedRepository = parsedRepositories.find(
    (repository) => repository.owner && repository.owner.toLowerCase() !== parsedOwner.toLowerCase()
  );
  if (mismatchedRepository) {
    throw new Error(
      `Repository '${mismatchedRepository.input}' includes owner '${mismatchedRepository.owner}', which does not match the resolved owner '${parsedOwner}'.`
    );
  }
  return {
    owner: parsedOwner,
    repositories: parsedRepositories.map((repository) => repository.name)
  };
}
function resolveInstallationTarget(options, defaultOwner) {
  const repositories = splitRepositoryNames(options.repositories ?? options.repositoryNames);
  if (options.enterprise) {
    if (options.owner || repositories.length > 0) {
      throw new Error("Cannot use 'enterprise' with 'owner' or 'repositories'");
    }
    return { type: "enterprise", enterprise: options.enterprise };
  }
  const owner = assertValue(options.owner ?? defaultOwner, "owner is required to discover installation ID");
  if (repositories.length === 0) {
    return { type: "owner", owner };
  }
  return { type: "repository", owner, repositories };
}
function createGitHubAppAuth(options) {
  assertValue(options.appClientId, "appClientId is required");
  assertValue(options.signer, "signer is required");
  const appClientId = options.appClientId;
  const signer = options.signer;
  const defaultOwner = options.defaultOwner;
  const refreshWindowMs = options.refreshWindowMs ?? defaultRefreshWindowMs;
  const githubApiUrl = options.githubApiUrl ?? defaultGitHubApiUrl;
  const installationCache = /* @__PURE__ */ new Map();
  const tokenCache = /* @__PURE__ */ new Map();
  async function createJwt() {
    const now = Math.floor(Date.now() / 1e3);
    const iat = now - 60;
    const exp = now + 9 * 60;
    const header = base64url(JSON.stringify({ typ: "JWT", alg: "RS256" }));
    const payload = base64url(JSON.stringify({ iat, exp, iss: appClientId }));
    const signingInput = `${header}.${payload}`;
    const signature = await signer(signingInput);
    return `${signingInput}.${signature}`;
  }
  async function discoverInstallation(target) {
    const cacheKey = JSON.stringify(target);
    const cached = installationCache.get(cacheKey);
    if (cached !== void 0) {
      return cached;
    }
    const jwt = await createJwt();
    let installation;
    switch (target.type) {
      case "enterprise":
        installation = await requestJson(
          `${githubApiUrl}/enterprises/${target.enterprise}/installation`,
          { headers: githubHeaders(jwt) },
          "Could not discover GitHub App installation ID"
        );
        break;
      case "owner":
        try {
          installation = await requestJson(
            `${githubApiUrl}/orgs/${target.owner}/installation`,
            { headers: githubHeaders(jwt) },
            "Could not discover GitHub App installation ID"
          );
        } catch (error2) {
          if (!(error2 instanceof GitHubRequestError) || error2.status !== 404) {
            throw error2;
          }
          installation = await requestJson(
            `${githubApiUrl}/users/${target.owner}/installation`,
            { headers: githubHeaders(jwt) },
            "Could not discover GitHub App installation ID"
          );
        }
        break;
      case "repository":
        installation = await requestJson(
          `${githubApiUrl}/repos/${target.owner}/${assertValue(target.repositories[0], "repository is required")}/installation`,
          { headers: githubHeaders(jwt) },
          "Could not discover GitHub App installation ID"
        );
        break;
    }
    const result = {
      id: requiredIntegerProperty(installation, "id", "GitHub did not return an installation ID"),
      appSlug: requiredStringProperty(installation, "app_slug", "GitHub did not return an App slug")
    };
    installationCache.set(cacheKey, result);
    return result;
  }
  async function getInstallationToken(options2) {
    const target = resolveInstallationTarget(options2, defaultOwner);
    const permissions = validatePermissions(options2.permissions);
    return retryTransient(async () => {
      const installation = await discoverInstallation(target);
      const repositories = target.type === "repository" ? target.repositories : [];
      const cacheKey = JSON.stringify({
        installationId: installation.id,
        repositories: [...repositories].sort(),
        permissions: stableObject(permissions)
      });
      const cached = tokenCache.get(cacheKey);
      if (cached && Date.now() < new Date(cached.expiresAt).getTime() - refreshWindowMs) {
        return cached;
      }
      const jwt = await createJwt();
      const body = {
        ...repositories.length > 0 ? { repositories } : {},
        ...permissions ? { permissions } : {}
      };
      const token = await requestJson(
        `${githubApiUrl}/app/installations/${installation.id}/access_tokens`,
        {
          method: "POST",
          headers: githubHeaders(jwt, true),
          body: JSON.stringify(body)
        },
        "Could not create GitHub App installation token"
      );
      const result = {
        token: requiredStringProperty(token, "token", "GitHub did not return an installation token"),
        expiresAt: requiredStringProperty(
          token,
          "expires_at",
          "GitHub did not return an installation token expiration"
        ),
        installationId: installation.id,
        appSlug: installation.appSlug,
        repositories,
        permissions: isRecord(token) && isRecord(token["permissions"]) ? token["permissions"] : permissions ?? {}
      };
      tokenCache.set(cacheKey, result);
      return result;
    });
  }
  async function getToken(options2) {
    return (await getInstallationToken(options2)).token;
  }
  async function revokeToken(token) {
    await requestNoContent(
      `${githubApiUrl}/installation/token`,
      {
        method: "DELETE",
        headers: githubHeaders(token)
      },
      "Could not revoke GitHub App installation token"
    );
  }
  return {
    getInstallationToken,
    getToken,
    revokeToken
  };
}

// src/azureCliSigner.ts
var import_node_child_process = require("node:child_process");
var import_node_crypto = require("node:crypto");
var cachedAzCommand;
function isRecord2(value) {
  return typeof value === "object" && value !== null;
}
function base64ToBase64url(value) {
  return value.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function commandExists(command) {
  try {
    (0, import_node_child_process.execFileSync)("where.exe", [command], {
      encoding: "utf8",
      stdio: ["ignore", "ignore", "ignore"]
    });
    return true;
  } catch {
    return false;
  }
}
function azCommand() {
  if (cachedAzCommand) {
    return cachedAzCommand;
  }
  if (process.platform !== "win32") {
    cachedAzCommand = { command: "az", argsPrefix: [] };
    return cachedAzCommand;
  }
  for (const command of ["az.exe", "az.cmd", "az.bat", "az"]) {
    if (commandExists(command)) {
      cachedAzCommand = command.endsWith(".exe") ? { command, argsPrefix: [] } : { command: process.env["ComSpec"] || "cmd.exe", argsPrefix: ["/d", "/s", "/c", command] };
      return cachedAzCommand;
    }
  }
  throw new Error("Azure CLI (`az`) was not found on PATH");
}
function signDigest(keyId, digest) {
  const { command, argsPrefix } = azCommand();
  try {
    return (0, import_node_child_process.execFileSync)(command, [
      ...argsPrefix,
      "keyvault",
      "key",
      "sign",
      "--id",
      keyId,
      "--algorithm",
      "RS256",
      "--digest",
      digest,
      "--query",
      "signature",
      "--output",
      "tsv",
      "--only-show-errors"
    ], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    }).trim();
  } catch (error2) {
    if (isRecord2(error2)) {
      if (error2["code"] === "ENOENT") {
        throw new Error("Azure CLI (`az`) was not found on PATH");
      }
      const errorStderr = error2["stderr"];
      const stderr = Buffer.isBuffer(errorStderr) ? errorStderr.toString("utf8").trim() : "";
      if (typeof error2["status"] === "number") {
        throw new Error(
          `Azure Key Vault signing failed with exit code ${error2["status"]}${stderr ? `: ${stderr}` : ""}`
        );
      }
    }
    throw new Error("Azure Key Vault signing failed");
  }
}
function createAzureCliKeyVaultSigner(keyId) {
  if (!keyId) {
    throw new Error("keyId is required");
  }
  return async (signingInput) => {
    const digest = (0, import_node_crypto.createHash)("sha256").update(signingInput).digest("base64");
    const signature = signDigest(keyId, digest);
    if (!signature) {
      throw new Error("Azure Key Vault did not return a signature");
    }
    return base64ToBase64url(signature);
  };
}

// src/proxy.ts
var proxyEnvironmentKeys = [
  "https_proxy",
  "HTTPS_PROXY",
  "http_proxy",
  "HTTP_PROXY"
];
function proxyEnvironmentConfigured() {
  return proxyEnvironmentKeys.some((key) => process.env[key]);
}
function nativeProxySupportEnabled() {
  return process.env["NODE_USE_ENV_PROXY"] === "1";
}
function ensureNativeProxySupport() {
  if (!proxyEnvironmentConfigured() || nativeProxySupportEnabled()) {
    return;
  }
  throw new Error(
    "A proxy environment variable is set, but Node.js native proxy support is not enabled. Set NODE_USE_ENV_PROXY=1 before running this tool."
  );
}

// src/main.ts
var isPostStateName = "is-post";
var permissionInputNames = [
  "actions",
  "administration",
  "artifact-metadata",
  "attestations",
  "checks",
  "codespaces",
  "contents",
  "custom-properties-for-organizations",
  "dependabot-secrets",
  "deployments",
  "discussions",
  "email-addresses",
  "enterprise-custom-properties-for-organizations",
  "environments",
  "followers",
  "git-ssh-keys",
  "gpg-keys",
  "interaction-limits",
  "issues",
  "members",
  "merge-queues",
  "metadata",
  "organization-administration",
  "organization-announcement-banners",
  "organization-copilot-seat-management",
  "organization-custom-org-roles",
  "organization-custom-properties",
  "organization-custom-roles",
  "organization-events",
  "organization-hooks",
  "organization-packages",
  "organization-personal-access-token-requests",
  "organization-personal-access-tokens",
  "organization-plan",
  "organization-projects",
  "organization-secrets",
  "organization-self-hosted-runners",
  "organization-user-blocking",
  "packages",
  "pages",
  "profile",
  "pull-requests",
  "repository-custom-properties",
  "repository-hooks",
  "repository-projects",
  "secret-scanning-alerts",
  "secrets",
  "security-events",
  "single-file",
  "starring",
  "statuses",
  "team-discussions",
  "vulnerability-alerts",
  "workflows"
];
function requiredValue(value, message) {
  if (!value) {
    throw new Error(message);
  }
  return value;
}
function permissionKeyFromInputName(inputName) {
  return inputName.replaceAll("-", "_");
}
function getPermissions() {
  const permissions = {};
  for (const inputName of permissionInputNames) {
    const value = getInput(`permission-${inputName}`);
    if (value) {
      permissions[permissionKeyFromInputName(inputName)] = value;
    }
  }
  return Object.keys(permissions).length === 0 ? void 0 : permissions;
}
function getAppClientId() {
  return requiredValue(getInput("client-id"), "client-id must be provided");
}
function getDefaultRepository() {
  const [owner, repository] = (process.env["GITHUB_REPOSITORY"] ?? "").split("/");
  return {
    owner: requiredValue(owner, "GITHUB_REPOSITORY must be set when owner and repositories are omitted"),
    repository: requiredValue(repository, "GITHUB_REPOSITORY must include owner and repository")
  };
}
function getDefaultOwner() {
  return requiredValue(
    process.env["GITHUB_REPOSITORY_OWNER"],
    "GITHUB_REPOSITORY_OWNER must be set when owner is omitted"
  );
}
function getTokenOptions() {
  const enterprise = getInput("enterprise");
  const owner = getInput("owner");
  const repositories = splitRepositoryNames(getInput("repositories"));
  const permissions = getPermissions();
  if (enterprise) {
    if (owner || repositories.length > 0) {
      throw new Error("Cannot use 'enterprise' input with 'owner' or 'repositories' inputs");
    }
    return { enterprise, permissions };
  }
  if (!owner && repositories.length === 0) {
    const defaultRepository = getDefaultRepository();
    return { owner: defaultRepository.owner, repositories: [defaultRepository.repository], permissions };
  }
  if (owner && repositories.length === 0) {
    return { owner, permissions };
  }
  return { ...normalizeRepositoryTarget(owner || void 0, repositories, getDefaultOwner()), permissions };
}
function tokenExpiresIn(expiresAt) {
  return Math.round((new Date(expiresAt).getTime() - Date.now()) / 1e3);
}
function getGitHubAuth() {
  const keyId = getInput("key-id", { required: true });
  return createGitHubAppAuth({
    appClientId: getAppClientId(),
    signer: createAzureCliKeyVaultSigner(keyId),
    githubApiUrl: getInput("github-api-url") || "https://api.github.com"
  });
}
async function main() {
  try {
    ensureNativeProxySupport();
    saveState(isPostStateName, "true");
    const githubAuth = getGitHubAuth();
    const installationToken = await githubAuth.getInstallationToken(getTokenOptions());
    setSecret(installationToken.token);
    setOutput("token", installationToken.token);
    setOutput("expires-at", installationToken.expiresAt);
    setOutput("installation-id", installationToken.installationId.toString());
    setOutput("app-slug", installationToken.appSlug);
    if (!getBooleanInput("skip-token-revoke")) {
      saveState("token", installationToken.token);
      saveState("expiresAt", installationToken.expiresAt);
    }
  } catch (error2) {
    setFailed(error2 instanceof Error ? error2.message : String(error2));
  }
}
async function post() {
  try {
    if (getBooleanInput("skip-token-revoke")) {
      info("Token revocation was skipped");
      return;
    }
    const token = getState("token");
    if (!token) {
      info("Token is not set");
      return;
    }
    const expiresAt = getState("expiresAt");
    if (expiresAt && tokenExpiresIn(expiresAt) < 0) {
      info("Token expired, skipping token revocation");
      return;
    }
    ensureNativeProxySupport();
    await getGitHubAuth().revokeToken(token);
    info("Token revoked");
  } catch (error2) {
    warning(`Token revocation failed: ${error2 instanceof Error ? error2.message : String(error2)}`);
  }
}
if (getState(isPostStateName) === "true") {
  void post();
} else {
  void main();
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  main,
  post
});

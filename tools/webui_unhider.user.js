// ==UserScript==
// @name         5G ODU (JODU52041) WebUI Unhider & Feature Unlocker
// @namespace    http://tampermonkey.net/
// @version      1.0
// @description  Unhide hidden WebUI controls (5G Band selection, APN settings, Router/Bridge mode, SMS inbox/outbox) on JODU52041 FWA CPE
// @match        https://192.168.225.1/*
// @grant        none
// @run-at       document-start
// ==/UserScript==

(function() {
    'use strict';

    console.log("[5G-ODU-Unlocker] Initializing WebUI Unhider...");

    // 1. Force inject style to make hidden elements visible and interactive
    const style = document.createElement('style');
    style.id = "odu-unlocker-styles";
    style.textContent = `
        .jioHide { display: block !important; }
        .jioSideMenuSubMenuItem.jioHide { display: flex !important; }
        .jioDisable { pointer-events: auto !important; opacity: 1 !important; }
        input:disabled, select:disabled, button:disabled {
            opacity: 1 !important;
            cursor: pointer !important;
            pointer-events: auto !important;
        }
    `;
    (document.head || document.documentElement).appendChild(style);

    // 2. Intercept XMLHttpRequest to force webui_mask = 0 on background polling
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function(method, url) {
        this._reqUrl = url;
        return origOpen.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function(body) {
        if (this._reqUrl && this._reqUrl.includes("/restful/engtool/webui_mask")) {
            const fakeResp = JSON.stringify({
                "Status": "ok",
                "ModuleCommand": "/engtool/webui_mask",
                "Result": { "enable": "0" }
            });
            Object.defineProperty(this, 'responseText', { get: () => fakeResp, configurable: true });
            Object.defineProperty(this, 'response', { get: () => fakeResp, configurable: true });
        }
        return origSend.apply(this, arguments);
    };

    // 3. Periodic DOM unlocker to strip disabled attributes
    function unlockDOM() {
        if (!document.getElementById("odu-unlocker-styles")) {
            (document.head || document.documentElement).appendChild(style);
        }

        document.querySelectorAll('input:disabled, select:disabled, button:disabled').forEach(el => {
            el.removeAttribute('disabled');
            el.disabled = false;
        });

        document.querySelectorAll('.jioDisable').forEach(el => {
            el.classList.remove('jioDisable');
        });

        document.querySelectorAll('.jioSideMenuSubMenuItem.jioHide').forEach(el => {
            el.classList.remove('jioHide');
            el.style.display = 'flex';
        });
    }

    setInterval(unlockDOM, 400);
    window.addEventListener('DOMContentLoaded', unlockDOM);
    window.addEventListener('load', unlockDOM);

    console.log("[5G-ODU-Unlocker] Active: Hidden controls and menus enabled.");
})();

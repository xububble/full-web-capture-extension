// Page geometry and scrolling live here; page.js only coordinates capture frames.
(function() {
    'use strict';

    var MAX_PAGE_DIMENSION = 50000;
    var MESSAGE_SELECTOR = '[data-message-author-role], [data-testid^="conversation-turn-"], ' +
        'user-query, model-response, .conversation-container, ' +
        '.ai-agent .message-item[data-msg-id], .ai-agent-share .message-item[data-msg-id]';

    function findConversationRoot(documentRoot) {
        var isChatSite = /(^|\.)chatgpt\.com$|(^|\.)chat\.openai\.com$|^gemini\.google\.com$/.test(location.hostname);
        // Message markers also identify embedded Copilots outside the known AI hostnames.
        var messages = Array.from(document.querySelectorAll(MESSAGE_SELECTOR));
        var candidates = new Map();

        function isScrollPanel(element, allowShort) {
            if (element === documentRoot || element === document.body ||
                element.closest('aside, nav, pre, code, textarea, [contenteditable="true"]')) {
                return false;
            }
            var rect = element.getBoundingClientRect();
            return element.clientWidth >= 240 && element.clientHeight >= 150 &&
                rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth &&
                /^(auto|scroll)$/.test(getComputedStyle(element).overflowY) &&
                (allowShort || element.scrollHeight > element.clientHeight + 1);
        }

        // A message's nearest scrollable ancestor excludes sidebars and code blocks.
        messages.forEach(function(message) {
            for (var element = message.parentElement; element && element !== documentRoot; element = element.parentElement) {
                if (isScrollPanel(element, true)) {
                    candidates.set(element, (candidates.get(element) || 0) + 1);
                    break;
                }
            }
        });

        var selected = null;
        var mostMessages = 0;
        candidates.forEach(function(count, element) {
            if (count > mostMessages) {
                selected = element;
                mostMessages = count;
            }
        });
        if (selected) {
            return selected;
        }

        // Semantic main regions also cover changed class names and other chat UIs.
        if (!isChatSite && documentRoot.scrollHeight > window.innerHeight + 1) {
            return documentRoot;
        }
        var largestArea = 0;
        document.querySelectorAll('main, [role="main"], chat-window').forEach(function(main) {
            [main].concat(Array.from(main.querySelectorAll('*'))).forEach(function(element) {
                if (isScrollPanel(element, isChatSite)) {
                    var area = element.clientWidth * element.clientHeight;
                    if (area > largestArea) {
                        largestArea = area;
                        selected = element;
                    }
                }
            });
        });
        return selected || documentRoot;
    }

    function create() {
        var documentRoot = document.scrollingElement || document.documentElement;
        var element = findConversationRoot(documentRoot);
        var isDocument = element === documentRoot;
        var originalX = element.scrollLeft;
        var originalY = element.scrollTop;
        var documentX = window.scrollX;
        var documentY = window.scrollY;
        var styleChanges = [];

        function setCaptureStyle(node, property, value) {
            styleChanges.push({
                node: node, property: property,
                value: node.style.getPropertyValue(property),
                priority: node.style.getPropertyPriority(property)
            });
            node.style.setProperty(property, value, 'important');
        }

        setCaptureStyle(element, 'scroll-behavior', 'auto');
        setCaptureStyle(element, 'scroll-snap-type', 'none');
        setCaptureStyle(element, 'overflow-anchor', 'none');

        function getViewport() {
            if (isDocument) {
                return { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight, offsetX: 0, offsetY: 0 };
            }
            var rect = element.getBoundingClientRect();
            var left = rect.left + element.clientLeft;
            var top = rect.top + element.clientTop;
            var x = Math.max(0, left);
            var y = Math.max(0, top);
            return {
                x: x, y: y,
                width: Math.min(window.innerWidth, left + element.clientWidth) - x,
                height: Math.min(window.innerHeight, top + element.clientHeight) - y,
                offsetX: x - left, offsetY: y - top
            };
        }

        if (!isDocument) {
            var viewport = getViewport();
            var hidden = new Set();
            function hideOverlay(node) {
                if (hidden.has(node) || node === element || node.contains(element) || node.querySelector(MESSAGE_SELECTOR)) {
                    return;
                }
                var rect = node.getBoundingClientRect();
                if (rect.right > viewport.x && rect.left < viewport.x + viewport.width &&
                    rect.bottom > viewport.y && rect.top < viewport.y + viewport.height) {
                    hidden.add(node);
                    setCaptureStyle(node, 'visibility', 'hidden');
                }
            }

            // Keep layout intact while removing controls that would repeat or cover messages.
            document.querySelectorAll('*').forEach(function(node) {
                if (/^(fixed|sticky)$/.test(getComputedStyle(node).position)) {
                    hideOverlay(node);
                }
            });
            document.querySelectorAll('textarea, [contenteditable="true"], input-area-v2, input-container').forEach(function(editor) {
                if (editor.closest(MESSAGE_SELECTOR)) {
                    return;
                }
                var node = editor;
                while (node.parentElement && node.parentElement !== element &&
                    !node.parentElement.contains(element) && !node.parentElement.querySelector(MESSAGE_SELECTOR)) {
                    node = node.parentElement;
                }
                hideOverlay(node);
            });
        }

        function scrollTo(x, y) {
            if (isDocument) {
                window.scrollTo(x, y);
            }
            element.scrollLeft = x;
            element.scrollTop = y;
        }

        return {
            getX: function() { return element.scrollLeft; },
            getY: function() { return element.scrollTop; },
            scrollTo: scrollTo,
            getViewport: getViewport,
            getSize: function() {
                if (!isDocument) {
                    return {
                        width: Math.min(MAX_PAGE_DIMENSION, element.scrollWidth),
                        height: Math.min(MAX_PAGE_DIMENSION, element.scrollHeight)
                    };
                }
                var body = document.body;
                return {
                    width: Math.min(MAX_PAGE_DIMENSION, Math.max(window.innerWidth,
                        element.scrollWidth, body ? body.scrollWidth : 0, body ? body.offsetWidth : 0)),
                    height: Math.min(MAX_PAGE_DIMENSION, Math.max(window.innerHeight,
                        element.scrollHeight, body ? body.scrollHeight : 0, body ? body.offsetHeight : 0))
                };
            },
            restore: function() {
                // Restore the position before re-enabling CSS smooth scrolling / snapping.
                scrollTo(originalX, originalY);
                if (!isDocument) {
                    window.scrollTo(documentX, documentY);
                }
                styleChanges.reverse().forEach(function(change) {
                    if (change.value) {
                        change.node.style.setProperty(change.property, change.value, change.priority);
                    } else {
                        change.node.style.removeProperty(change.property);
                    }
                    if (change.node.getAttribute('style') === '') {
                        change.node.removeAttribute('style');
                    }
                });
            }
        };
    }

    window.CaptureTarget = { create: create };
})();

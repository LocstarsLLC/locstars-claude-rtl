'use strict';

function render(mode) {
    document.querySelectorAll('.opt').forEach(function (el) {
        var input = el.querySelector('input');
        var sel = input.value === mode;
        input.checked = sel;
        el.classList.toggle('sel', sel);
    });
}

chrome.storage.sync.get({ mode: 'auto' }, function (items) {
    render(items.mode);
});

document.querySelectorAll('input[name="mode"]').forEach(function (input) {
    input.addEventListener('change', function () {
        chrome.storage.sync.set({ mode: input.value });
        render(input.value);
    });
});

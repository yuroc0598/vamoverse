window.addEventListener('resize', () => { if (S.mode === 'web') render(); });
(typeof START === 'function' ? START : () => setPerson('a'))();
render();

import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// As in index.html, which the tests do not load.
document.documentElement.lang = 'he';
document.documentElement.dir = 'rtl';

// Testing Library only does this by itself when the test functions are globals.
afterEach(cleanup);

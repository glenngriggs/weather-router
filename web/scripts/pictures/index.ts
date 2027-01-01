/** Draws the pictures of the README that are not on the site. makePictures.ts takes them. */

import '@fontsource/b612/400.css';
import '@fontsource/b612/700.css';
import { mount } from 'svelte';
import '../../src/page/styles.css';
import Diagram from './Diagram.svelte';
import Isochrones from './Isochrones.svelte';
import RaceErrors from './RaceErrors.svelte';
import { findIsochrones } from './isochrones';

const target = document.body;
mount(Diagram, { target });
mount(RaceErrors, { target });
mount(Isochrones, { target, props: await findIsochrones() });

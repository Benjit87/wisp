import libraries from '../../../dist/libraries.json' with { type: 'json' };
import { configureLibraries } from './module-registry';

configureLibraries(libraries);

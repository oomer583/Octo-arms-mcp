'use strict';
// The existing loader re-imports this arm after every approved change.
const recipes = require('../lib/recipes');
module.exports = { tools: [...recipes.build(), ...recipes.loadTools()] };

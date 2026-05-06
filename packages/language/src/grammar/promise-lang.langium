grammar PromiseLang

import "./metamodel"

import "./declarations"
import "./expressions"
import "./statements"
import "./promises"
import "./types"

entry Module returns Module:
    (declarations+=Declaration)*
;

hidden terminal WS: /\s+/;
hidden terminal ML_COMMENT: /\/\*[\s\S]*?\*\//;
hidden terminal SL_COMMENT: /\/\/[^\n\r]*/;

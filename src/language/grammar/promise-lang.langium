grammar PromiseLang

import "./declarations"
import "./expressions"
import "./statements"
import "./types"

entry Module returns Module:
    (declarations+=Declaration)*
;

hidden terminal WS: /\s+/;
hidden terminal ML_COMMENT: /\/\*[\s\S]*?\*\//;
hidden terminal SL_COMMENT: /\/\/[^\n\r]*/;

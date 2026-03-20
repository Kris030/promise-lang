grammar PromiseLang

import "./declarations"
import "./expressions"
import "./statements"
import "./types"

entry Model:
    (declarations+=Declaration)*
;

terminal ID: /[_a-zA-Z][\w_]*/;

hidden terminal WS: /\s+/;
hidden terminal ML_COMMENT: /\/\*[\s\S]*?\*\//;
hidden terminal SL_COMMENT: /\/\/[^\n\r]*/;

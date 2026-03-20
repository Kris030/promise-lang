import "./promise-lang"

ReturnStmt:
    'return' (expr=Expression)? ';'
;

IfStmt:
    'if' condition=Expression '{'
        (stmts+=Statement)*
    '}' ('else' '{'
        (elseStmts+=Statement)*
    '}' )?
;

LoopStmt:
    'loop' '{' (stmts+=Statement)* '}'
;

WhileLoopStmt:
    'while' condition=Expression '{'
        (stmts+=Statement)*
    '}'
;

BlockStmt:
    '{' (statements+=Statement)* '}'
;

AssignmentStmt:
    var=[VariableDeclaration] '=' val=Expression ';'
;

Statement:
    (
        BlockStmt      |
        Declaration    |
        ReturnStmt     |
        IfStmt         |
        LoopStmt       |
        WhileLoopStmt  |
        AssignmentStmt
    )
;

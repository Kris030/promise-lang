import "./promise-lang"

ReturnStmt:
    'return' (expr=Expression)? ';'
;

// interface Statement {
// }

// interface CompositeStatement extends Statement {
//     stmts: Statement[]
// }

// interface ElseStmt extends CompositeStatement {}

IfStmt:
    'if' '(' condition=Expression ')' block=BlockStmt

    ('else' (else=BlockStmt | elif=IfStmt))?
;

LoopStmt:
    'loop' block=BlockStmt
;

WhileLoopStmt:
    'while' '(' condition=Expression ')' block=BlockStmt
;

BlockStmt:
    '{' (stmts+=Statement)* '}'
;

AssignmentStmt:
    left=Expression '=' val=Expression ';'
;

Statement:
    AssignmentStmt |
    WhileLoopStmt  |
    Declaration    |
    ReturnStmt     |
    BlockStmt      |
    LoopStmt       |
    IfStmt
;

// choose(arr1, arr2, rand())[0] = 123;

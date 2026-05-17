import "./promise-lang"

ReturnStmt returns ReturnStmt:
    'return' (expr=Expression)? ';'
;

// interface Statement {
// }

// interface CompositeStatement extends Statement {
//     stmts: Statement[]
// }

// interface ElseStmt extends CompositeStatement {}

IfStmt returns IfStmt:
    'if' '(' condition=Expression ')' block=BlockStmt

    ('else' else=(BlockStmt | IfStmt))?
;

LoopStmt returns LoopStmt:
    'loop' block=BlockStmt
;

WhileLoopStmt returns WhileLoopStmt:
    'while' '(' condition=Expression ')' block=BlockStmt
;

BlockStmt returns BlockStmt:
    '{' (stmts+=Statement)* '}'
;

AssignmentStmt returns AssignmentStmt:
    left=Expression '=' val=Expression ';'
;

ExpressionStmt returns ExpressionStmt:
    expr=Expression ';'
;

Statement returns Statement:
    ExpressionStmt |
    AssignmentStmt |
    WhileLoopStmt  |
    Declaration    |
    ReturnStmt     |
    BlockStmt      |
    LoopStmt       |
    IfStmt
;

// choose(arr1, arr2, rand())[0] = 123;

import { AstUtils, GrammarUtils, GrammarAST } from 'langium';
import { PromiseLangGrammar } from 'promise-lang-language';
import * as fs from 'node:fs/promises';
import { Command } from 'commander';
import * as path from 'node:path';
import * as url from 'node:url';

const __dirname = url.fileURLToPath(new URL('.', import.meta.url));

const packagePath = path.resolve(__dirname, '..', 'package.json');
const packageContent = await fs.readFile(packagePath, 'utf-8');

export async function getTopologicalSortOfRulesAction(fileName: string, { filterNames }: { filterNames?: string }): Promise<void> {
    // const services = createPromiseLangServices(NodeFileSystem).PromiseLang;
    // const model = await extractAstNode<Module>(fileName, services);

    // console.log(chalk.green(`JavaScript code generated successfully: ${generatedFilePath}`));

    const grammar = PromiseLangGrammar();
    const entry = GrammarUtils.getEntryRule(grammar);
    if (!entry) {
        console.error('No entry rule??');
        return;
    }

    const rules = [entry as GrammarAST.AbstractRule];
    const visited = new Set<string>();

    let names = [];

    while (rules.length > 0) {
        const r = rules.pop()!;

        visited.add(r.name);
        names.push(r.name);

        for (const node of AstUtils.streamAllContents(r)) {
            if (GrammarAST.isRuleCall(node) && !GrammarAST.isTerminalRuleCall(node)) {
                const refRule = node.rule.ref;
                if (refRule && !visited.has(refRule.name)) {
                    rules.push(refRule);
                }
            }
        }
    }

    if (filterNames) {
        console.log('filter names: ' + filterNames);

        const fn = new Set(filterNames.split('\n'));
        names = names.filter(n => fn.has(`${n}.svg`));
    }

    await fs.writeFile(fileName, names.join('\n'), 'utf-8');
};

export default function (): void {
    const program = new Command();

    program.version(JSON.parse(packageContent).version);

    program
        .command('get-rules-topo')
        .argument('<file>', `output file containing a newline separated list of the name of the rules`)
        .option('-f, --filter-names <NAMES>', 'comma separated list of names to filter to')
        .description('generates a topological order of the grammar rules of the language')
        .action(getTopologicalSortOfRulesAction);

    program.parse(process.argv);
}

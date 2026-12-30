import {
  ApplicationIntegrationType,
  InteractionContextType,
  REST,
  Routes,
  SlashCommandBuilder,
  type RESTPostAPIChatInputApplicationCommandsJSONBody,
} from 'discord.js';
import {
  DISCORD_SNOWFLAKE_REGEX,
} from '../types/phase1.js';
import { sanitizeErrorWithSecrets } from '../types/phase3.js';
import {
  BotCommandRegistrationError,
  type RegisterCommandsTransport,
  type RegisterGlobalCommandsOptions,
  type RegisterGlobalCommandsResult,
} from '../types/phase4.js';

const GLOBAL_COMMAND_CONTEXTS = [
  InteractionContextType.Guild,
  InteractionContextType.BotDM,
  InteractionContextType.PrivateChannel,
] as const;

function commandBuilder(name: string, description: string): SlashCommandBuilder {
  return new SlashCommandBuilder()
    .setName(name)
    .setDescription(description)
    .setIntegrationTypes(ApplicationIntegrationType.UserInstall)
    .setContexts(...GLOBAL_COMMAND_CONTEXTS);
}

export function buildSlashCommandDefinitions(): readonly RESTPostAPIChatInputApplicationCommandsJSONBody[] {
  const definitions = [
    commandBuilder('agent', 'ابدأ مهمة جديدة')
      .addStringOption((option) =>
        option
          .setName('prompt')
          .setDescription('وصف المهمة')
          .setRequired(true),
      )
      .addBooleanOption((option) =>
        option
          .setName('need-approval')
          .setDescription('اطلب موافقة المالك قبل التغييرات'),
      ),
    commandBuilder('watch', 'إدارة قواعد المراقبة')
      .addStringOption((option) =>
        option
          .setName('rule')
          .setDescription('قاعدة المراقبة الجديدة'),
      ),
    commandBuilder('status', 'اعرض الحالة التشغيلية'),
    commandBuilder('cancel', 'ألغِ المهمة النشطة'),
    commandBuilder('memory', 'إدارة الذاكرة المحفوظة')
      .addSubcommand((subcommand) =>
        subcommand
          .setName('list')
          .setDescription('اعرض عناصر الذاكرة'),
      )
      .addSubcommand((subcommand) =>
        subcommand
          .setName('forget')
          .setDescription('احذف عنصر ذاكرة')
          .addIntegerOption((option) =>
            option
              .setName('id')
              .setDescription('معرّف عنصر الذاكرة')
              .setMinValue(1)
              .setRequired(true),
          ),
      ),
  ];

  return definitions.map((definition) => definition.toJSON());
}

function createRestTransport(botToken: string): RegisterCommandsTransport {
  const rest = new REST({ version: '10' }).setToken(botToken);
  return {
    async putGlobalCommands(botClientId, commands) {
      const registered = await rest.put(
        Routes.applicationCommands(botClientId),
        { body: commands },
      ) as readonly { readonly name: string }[];
      return registered;
    },
  };
}

export async function registerGlobalCommands(
  options: RegisterGlobalCommandsOptions,
): Promise<RegisterGlobalCommandsResult> {
  const botToken =
    typeof options.botToken === 'string' ? options.botToken.trim() : '';
  if (botToken.length === 0) {
    throw new BotCommandRegistrationError('botToken must be non-empty.');
  }

  const botClientId =
    typeof options.botClientId === 'string' ? options.botClientId.trim() : '';
  if (!DISCORD_SNOWFLAKE_REGEX.test(botClientId)) {
    throw new BotCommandRegistrationError(
      'botClientId must be a valid Discord snowflake.',
    );
  }

  const commands = buildSlashCommandDefinitions();
  const transport = options.transport ?? createRestTransport(botToken);
  try {
    const registered = await transport.putGlobalCommands(botClientId, commands);
    return {
      registeredCount: registered.length,
      commandNames: registered.map((command) => command.name),
    };
  } catch (error) {
    const sanitized = sanitizeErrorWithSecrets(error, [
      botToken,
      ...(options.secretsToRedact ?? []),
    ]);
    throw new BotCommandRegistrationError(
      `Failed to register global commands: ${sanitized.message}`,
      sanitized,
    );
  }
}

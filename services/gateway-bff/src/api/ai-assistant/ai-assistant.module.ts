import { Module } from '@nestjs/common';
import { ServiceRegistryClient } from '../../infrastructure/clients/service-registry.client';
import { AuthServiceClient } from '../../infrastructure/clients/auth-service.client';
import { AiAssistantController } from './ai-assistant.controller';

@Module({
  controllers: [AiAssistantController],
  providers: [ServiceRegistryClient, AuthServiceClient],
})
export class AiAssistantModule {}


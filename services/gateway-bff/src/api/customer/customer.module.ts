import {
  All,
  Controller,
  Module,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';

import { GatewayAuthGuard } from '../../common/guards/gateway-auth.guard';
import { GatewayRoleGuard } from '../../common/guards/gateway-role.guard';
import { AuthServiceClient } from '../../infrastructure/clients/auth-service.client';
import { GatewayProxyClient } from '../../infrastructure/clients/gateway-proxy.client';
import { ServiceRegistryClient } from '../../infrastructure/clients/service-registry.client';
import { ShipmentCouriersService } from './shipment-couriers.service';
import { CustomerTicketsController } from './customer-tickets.controller';
import { CustomerTicketsService } from './customer-tickets.service';
import { MediaModule } from '../media/media.module';

@UseGuards(GatewayAuthGuard, GatewayRoleGuard)
@Controller('customer')
class CustomerController {
  constructor(
    private readonly gatewayProxyClient: GatewayProxyClient,
    private readonly shipmentCouriersService: ShipmentCouriersService,
  ) {}

  @All()
  handleRoot(@Res() response: Response): void {
    this.gatewayProxyClient.rejectMissingService('customer', response);
  }

  @All('*')
  async proxy(@Req() request: Request, @Res() response: Response): Promise<void> {
    const path = request.params['0'] ?? '';
    const enrichShipments = request.method === 'GET'
      && /^shipment\/shipments(?:\/[^/]+)?\/?$/.test(path);
    await this.gatewayProxyClient.forward(
      'customer',
      path,
      request,
      response,
      enrichShipments ? (payload) => this.shipmentCouriersService.enrich(
        payload, /^Bearer\s+(\S+)$/i.exec(request.headers.authorization ?? '')?.[1] ?? '',
      ) : undefined,
    );
  }
}

@Module({
  imports: [MediaModule],
  controllers: [CustomerTicketsController, CustomerController],
  providers: [
    AuthServiceClient,
    GatewayProxyClient,
    ServiceRegistryClient,
    GatewayAuthGuard,
    GatewayRoleGuard,
    ShipmentCouriersService,
    CustomerTicketsService,
  ],
})
export class CustomerModule {}

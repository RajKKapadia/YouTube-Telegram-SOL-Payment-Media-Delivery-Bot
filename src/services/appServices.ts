import type { AppConfig } from "../config.js";
import type { Repositories } from "../db/repositories.js";
import { DeliveryService } from "./deliveryService.js";
import { OrderService } from "./orderService.js";
import { PaymentService } from "./paymentService.js";

export interface AppServices {
  config: AppConfig;
  repositories: Repositories;
  orderService: OrderService;
  paymentService: PaymentService;
  deliveryService: DeliveryService;
}

export function createAppServices(config: AppConfig, repositories: Repositories): AppServices {
  return {
    config,
    repositories,
    orderService: new OrderService(config, repositories),
    paymentService: new PaymentService(config, repositories),
    deliveryService: new DeliveryService(repositories),
  };
}

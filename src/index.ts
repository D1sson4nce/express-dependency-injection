import "reflect-metadata"
import { buildModule, Injectable, Module, ModuleConfig, Type } from "@diss0nance/dependency-injection"
import { Router, NextFunction, Request, Response } from "express"

const CONTROLLER_KEY = Symbol("controller-path")
const ENDPOINT_KEY = Symbol("endpoints")
const PARAMETER_KEY = Symbol("parameter")

export type ExpressMethod = "use" | "get" | "put" | "patch" | "delete" | "head" | "options"
export type ParameterTypes = "req" | "res" | "next" | "headers" | "params" | "query" | "body"

export interface ControllerData {
    path: string
    middleware: []
}

export type ControllerInstance = Record<string, (...args: unknown[]) => void> 

export interface Endpoint {
    method: ExpressMethod
    path: string
    key: string
    middleware: NextFunction[]
}

export interface Parameter {
    type: ParameterTypes
    index: number
    propertyKey?: string
}

function resolvePath(...paths: string[]) {
    return paths.map(p => `/${p}`.replace(/\/{2,}/g, "/").replace(/\/+$/g, "")).join("") || "/"
}

export function ControllerData(path: string = "", middleware: NextFunction[] = []) {
    const func = Injectable({})
    return <T extends Type<any>>(constructor: T) => {
        func(constructor)
        Reflect.defineMetadata(CONTROLLER_KEY, <ControllerData>{ path: resolvePath(path), middleware }, constructor)
    }
}

export default function api(config: ModuleConfig) {
    config.dependencies ??= []
    const controllers = config.dependencies.filter(d => Reflect.hasOwnMetadata(CONTROLLER_KEY, d))

    const ApiModule = class<T extends Object> {
        readonly controllers: ControllerInstance[]
        constructor(...controllers: ControllerInstance[]) { this.controllers = controllers}
    }
    Reflect.defineMetadata("design:paramtypes", controllers, ApiModule)
    Module(config)(ApiModule)
    
    const module = buildModule(ApiModule)
    const controllerInstances = module.controllers
    
    const router = Router()
    
    for (const [i, controller] of controllers.entries()) {
        const instance = controllerInstances[i]
        const controllerData: ControllerData = Reflect.getOwnMetadata(CONTROLLER_KEY, controller)
        if(!controllerData) continue

        const endpoints: Endpoint[] = Reflect.getOwnMetadata(ENDPOINT_KEY, controller)
        for (const endpoint of endpoints) {
            const path = resolvePath(controllerData.path, endpoint.path)
            const middleware = [
                ...controllerData.middleware,
                ...endpoint.middleware
            ]

            router[endpoint.method](path, ...middleware, async (req, res, next) => {
                try {
                    const args = resolveParams(controller, endpoint.key, req, res, next)
                    const result = await instance[endpoint.key](...args)
                    if(result !== undefined && !res.headersSent) res.send(result)
                } catch (error) {
                    next(error)
                }
            })
        }
    }

    
    return router
}

function resolveParams(constructor: Type<any>, key: string, req: Request, res: Response, next: NextFunction) {
    const types: Function[] = Reflect.getMetadata("design:paramtypes", constructor.prototype, key) ?? []
    const parameters: Parameter[] = Reflect.getOwnMetadata(PARAMETER_KEY, constructor, key)
    
    return types.map((type, i) => {
        const parameter = parameters.find(p => p.index == i)
        if(!parameter) return

        switch(parameter.type) {
            case "req": return res;
            case "res": return req;
            case "next": return next;
            default: return parameter.propertyKey === undefined ? req[parameter.type] : req[parameter.type]?.[parameter.propertyKey]
        }
    })
}

function methodDecorator(method: ExpressMethod) {
    return (path: string = "", middleware: NextFunction[] = []) => (target: any, key: string, descriptor: PropertyDescriptor) => {
        const constructor = target.constructor
        const endpoints: Endpoint[] = Reflect.getOwnMetadata(ENDPOINT_KEY, constructor) ?? []
        endpoints.push({ method, path: resolvePath(path), key, middleware })
        Reflect.defineMetadata(ENDPOINT_KEY, endpoints, constructor)
    }
}

export const Use = methodDecorator("use")
export const Get = methodDecorator("get")
export const Put = methodDecorator("put")
export const Patch = methodDecorator("patch")
export const Delete = methodDecorator("delete")
export const Head = methodDecorator("head")
export const Options = methodDecorator("options")

interface ParameterDecoratorFactory {
    (target: object, key: string, index: number): void
    (name?: string): (target: object, key: string, index: number) => void
}

function parameterDecorator(type: ParameterTypes) {
    const apply = (propertyKey?: string) => (target: any, key: string, index: number) => {
        const constructor = target.constructor
        const parameters: Parameter[] = Reflect.getOwnMetadata(PARAMETER_KEY, constructor, key) ?? []
        parameters.push({ type, index, propertyKey })
        Reflect.defineMetadata(PARAMETER_KEY, parameters, constructor, key)
    }

    return ((...args: any[]) => {
        if(typeof args[2] === "number") {
            return apply(undefined)(args[0], args[1], args[2])
        }

        return apply(args[0])
    }) as ParameterDecoratorFactory
}

export const Req = parameterDecorator("req")()
export const Res = parameterDecorator("res")()
export const Next = parameterDecorator("next")()
export const Headers = parameterDecorator("headers")
export const Params = parameterDecorator("params")
export const Query = parameterDecorator("query")
export const Body = parameterDecorator("body")
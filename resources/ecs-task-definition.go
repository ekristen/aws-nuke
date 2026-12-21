package resources

import (
	"context"
	"errors"
	"time"

	"github.com/gotidy/ptr"
	"go.uber.org/ratelimit"

	"github.com/aws/aws-sdk-go-v2/service/ecs"
	ecstypes "github.com/aws/aws-sdk-go-v2/service/ecs/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

// Note: these are global, they really should be per-region
var ecsTaskDefinitionModifyActionsRateLimit = ratelimit.New(1,
	ratelimit.Per(1*time.Second), ratelimit.WithSlack(15))
var ecsTaskDefinitionDeleteActionsRateLimit = ratelimit.New(1,
	ratelimit.Per(1*time.Second), ratelimit.WithSlack(5))
var ecsTaskDefinitionReadActionsRateLimit = ratelimit.New(20,
	ratelimit.Per(1*time.Second), ratelimit.WithSlack(50))

const ECSTaskDefinitionResource = "ECSTaskDefinition"

func init() {
	registry.Register(&registry.Registration{
		Name:     ECSTaskDefinitionResource,
		Scope:    nuke.Account,
		Resource: &ECSTaskDefinition{},
		Lister:   &ECSTaskDefinitionLister{},
	})
}

// ECSTaskDefinitionClient is the subset of the ECS API used by ECSTaskDefinition.
type ECSTaskDefinitionClient interface {
	ListTaskDefinitions(ctx context.Context, params *ecs.ListTaskDefinitionsInput,
		optFns ...func(*ecs.Options)) (*ecs.ListTaskDefinitionsOutput, error)
	DescribeTaskDefinition(ctx context.Context, params *ecs.DescribeTaskDefinitionInput,
		optFns ...func(*ecs.Options)) (*ecs.DescribeTaskDefinitionOutput, error)
	DeregisterTaskDefinition(ctx context.Context, params *ecs.DeregisterTaskDefinitionInput,
		optFns ...func(*ecs.Options)) (*ecs.DeregisterTaskDefinitionOutput, error)
	DeleteTaskDefinitions(ctx context.Context, params *ecs.DeleteTaskDefinitionsInput,
		optFns ...func(*ecs.Options)) (*ecs.DeleteTaskDefinitionsOutput, error)
}

type ECSTaskDefinitionLister struct {
	mockSvc ECSTaskDefinitionClient
}

func (l *ECSTaskDefinitionLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)

	var svc ECSTaskDefinitionClient
	if l.mockSvc != nil {
		svc = l.mockSvc
	} else {
		svc = ecs.NewFromConfig(*opts.Config)
	}

	resources := make([]resource.Resource, 0)

	statuses := []ecstypes.TaskDefinitionStatus{
		ecstypes.TaskDefinitionStatusActive,
		ecstypes.TaskDefinitionStatusInactive,
		ecstypes.TaskDefinitionStatusDeleteInProgress,
	}

	for _, status := range statuses {
		params := &ecs.ListTaskDefinitionsInput{
			MaxResults: ptr.Int32(100),
			Status:     status,
		}

		for {
			ecsTaskDefinitionReadActionsRateLimit.Take()

			output, err := svc.ListTaskDefinitions(ctx, params)
			if err != nil {
				var errSkipRequest = liberrors.ErrSkipRequest("skip global")
				if errors.As(err, &errSkipRequest) {
					break
				}

				opts.Logger.Error("unable to list task definitions", "error", err)
				break
			}

			for _, taskDefinitionARN := range output.TaskDefinitionArns {
				ecsTaskDefinitionReadActionsRateLimit.Take()

				details, err := svc.DescribeTaskDefinition(ctx, &ecs.DescribeTaskDefinitionInput{
					TaskDefinition: ptr.String(taskDefinitionARN),
					// Tags are only returned when explicitly requested.
					Include: []ecstypes.TaskDefinitionField{ecstypes.TaskDefinitionFieldTags},
				})
				if err != nil {
					opts.Logger.Error("unable to describe task definition", "error", err)
					continue
				}

				resources = append(resources, &ECSTaskDefinition{
					svc:    svc,
					arn:    ptr.String(taskDefinitionARN),
					Name:   details.TaskDefinition.Family,
					Status: ptr.String(string(details.TaskDefinition.Status)),
					Tags:   details.Tags,
				})
			}

			if output.NextToken == nil {
				break
			}

			params.NextToken = output.NextToken
		}
	}

	return resources, nil
}

type ECSTaskDefinition struct {
	svc    ECSTaskDefinitionClient
	arn    *string
	Name   *string
	Status *string
	Tags   []ecstypes.Tag `description:"The tags associated with the task definition"`
}

func (r *ECSTaskDefinition) Filter() error {
	if *r.Status == string(ecstypes.TaskDefinitionStatusDeleteInProgress) {
		return errors.New("task definition is in delete in progress status")
	}

	return nil
}

func (r *ECSTaskDefinition) Remove(ctx context.Context) error {
	if *r.Status != string(ecstypes.TaskDefinitionStatusInactive) {
		ecsTaskDefinitionModifyActionsRateLimit.Take()

		_, err := r.svc.DeregisterTaskDefinition(ctx, &ecs.DeregisterTaskDefinitionInput{
			TaskDefinition: r.arn,
		})
		if err != nil {
			return err
		}
	}

	ecsTaskDefinitionDeleteActionsRateLimit.Take()

	_, err := r.svc.DeleteTaskDefinitions(ctx, &ecs.DeleteTaskDefinitionsInput{
		TaskDefinitions: []string{*r.arn},
	})

	return err
}

func (r *ECSTaskDefinition) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

// TODO(v4): switch to using name property
func (r *ECSTaskDefinition) String() string {
	return *r.arn
}

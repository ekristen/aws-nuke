package resources

import (
	"context"
	"errors"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/qconnect"
	qconnecttypes "github.com/aws/aws-sdk-go-v2/service/qconnect/types"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const QConnectAssistantResource = "QConnectAssistant"

// QConnectAssistantClient is the subset of the Q in Connect API used by QConnectAssistant, so it can
// be mocked.
type QConnectAssistantClient interface {
	ListAssistants(ctx context.Context, params *qconnect.ListAssistantsInput,
		optFns ...func(*qconnect.Options)) (*qconnect.ListAssistantsOutput, error)
	DeleteAssistant(ctx context.Context, params *qconnect.DeleteAssistantInput,
		optFns ...func(*qconnect.Options)) (*qconnect.DeleteAssistantOutput, error)
}

func init() {
	registry.Register(&registry.Registration{
		Name:     QConnectAssistantResource,
		Scope:    nuke.Account,
		Resource: &QConnectAssistant{},
		Lister:   &QConnectAssistantLister{},
	})
}

type QConnectAssistantLister struct {
	mockSvc QConnectAssistantClient
}

func (l *QConnectAssistantLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)

	var svc QConnectAssistantClient
	if l.mockSvc != nil {
		svc = l.mockSvc
	} else {
		svc = qconnect.NewFromConfig(*opts.Config)
	}

	var resources []resource.Resource

	paginator := qconnect.NewListAssistantsPaginator(svc, &qconnect.ListAssistantsInput{
		MaxResults: aws.Int32(100),
	})
	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for i := range resp.AssistantSummaries {
			assistant := &resp.AssistantSummaries[i]
			resources = append(resources, &QConnectAssistant{
				svc:              svc,
				ID:               assistant.AssistantId,
				ARN:              assistant.AssistantArn,
				Name:             assistant.Name,
				Type:             string(assistant.Type),
				Status:           string(assistant.Status),
				LastModifiedTime: assistant.LastModifiedTime,
				Tags:             assistant.Tags,
			})
		}
	}

	return resources, nil
}

type QConnectAssistant struct {
	svc              QConnectAssistantClient
	ID               *string           `description:"The identifier of the assistant"`
	ARN              *string           `description:"The ARN of the assistant"`
	Name             *string           `description:"The name of the assistant"`
	Type             string            `description:"The type of the assistant"`
	Status           string            `description:"The status of the assistant"`
	LastModifiedTime *time.Time        `description:"When the assistant was last modified"`
	Tags             map[string]string `description:"The tags associated with the assistant"`
}

func (r *QConnectAssistant) Filter() error {
	switch qconnecttypes.AssistantStatus(r.Status) {
	case qconnecttypes.AssistantStatusDeleted, qconnecttypes.AssistantStatusDeleteInProgress:
		return errors.New("assistant is already being deleted")
	case qconnecttypes.AssistantStatusCreateInProgress:
		return errors.New("cannot delete assistant while creation is in progress")
	default:
		return nil
	}
}

func (r *QConnectAssistant) Remove(ctx context.Context) error {
	_, err := r.svc.DeleteAssistant(ctx, &qconnect.DeleteAssistantInput{
		AssistantId: r.ID,
	})
	return err
}

func (r *QConnectAssistant) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *QConnectAssistant) String() string {
	if r.Name != nil {
		return *r.Name
	}
	return aws.ToString(r.ID)
}

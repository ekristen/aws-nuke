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

const QConnectKnowledgeBaseResource = "QConnectKnowledgeBase"

// QConnectKnowledgeBaseClient is the subset of the Q in Connect API used by QConnectKnowledgeBase,
// so it can be mocked.
type QConnectKnowledgeBaseClient interface {
	ListKnowledgeBases(ctx context.Context, params *qconnect.ListKnowledgeBasesInput,
		optFns ...func(*qconnect.Options)) (*qconnect.ListKnowledgeBasesOutput, error)
	DeleteKnowledgeBase(ctx context.Context, params *qconnect.DeleteKnowledgeBaseInput,
		optFns ...func(*qconnect.Options)) (*qconnect.DeleteKnowledgeBaseOutput, error)
}

func init() {
	registry.Register(&registry.Registration{
		Name:     QConnectKnowledgeBaseResource,
		Scope:    nuke.Account,
		Resource: &QConnectKnowledgeBase{},
		Lister:   &QConnectKnowledgeBaseLister{},
	})
}

type QConnectKnowledgeBaseLister struct {
	mockSvc QConnectKnowledgeBaseClient
}

func (l *QConnectKnowledgeBaseLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)

	var svc QConnectKnowledgeBaseClient
	if l.mockSvc != nil {
		svc = l.mockSvc
	} else {
		svc = qconnect.NewFromConfig(*opts.Config)
	}

	var resources []resource.Resource

	paginator := qconnect.NewListKnowledgeBasesPaginator(svc, &qconnect.ListKnowledgeBasesInput{
		MaxResults: aws.Int32(100),
	})
	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for i := range resp.KnowledgeBaseSummaries {
			kb := &resp.KnowledgeBaseSummaries[i]
			resources = append(resources, &QConnectKnowledgeBase{
				svc:              svc,
				ID:               kb.KnowledgeBaseId,
				ARN:              kb.KnowledgeBaseArn,
				Name:             kb.Name,
				Type:             string(kb.KnowledgeBaseType),
				Status:           string(kb.Status),
				LastModifiedTime: kb.LastModifiedTime,
				Tags:             kb.Tags,
			})
		}
	}

	return resources, nil
}

type QConnectKnowledgeBase struct {
	svc              QConnectKnowledgeBaseClient
	ID               *string           `description:"The identifier of the knowledge base"`
	ARN              *string           `description:"The ARN of the knowledge base"`
	Name             *string           `description:"The name of the knowledge base"`
	Type             string            `description:"The type of the knowledge base, for example MESSAGE_TEMPLATES"`
	Status           string            `description:"The status of the knowledge base"`
	LastModifiedTime *time.Time        `description:"When the knowledge base was last modified"`
	Tags             map[string]string `description:"The tags associated with the knowledge base"`
}

func (r *QConnectKnowledgeBase) Filter() error {
	switch qconnecttypes.KnowledgeBaseStatus(r.Status) {
	case qconnecttypes.KnowledgeBaseStatusDeleted, qconnecttypes.KnowledgeBaseStatusDeleteInProgress:
		return errors.New("knowledge base is already being deleted")
	case qconnecttypes.KnowledgeBaseStatusCreateInProgress:
		return errors.New("cannot delete knowledge base while creation is in progress")
	default:
		return nil
	}
}

func (r *QConnectKnowledgeBase) Remove(ctx context.Context) error {
	_, err := r.svc.DeleteKnowledgeBase(ctx, &qconnect.DeleteKnowledgeBaseInput{
		KnowledgeBaseId: r.ID,
	})
	return err
}

func (r *QConnectKnowledgeBase) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *QConnectKnowledgeBase) String() string {
	if r.Name != nil {
		return *r.Name
	}
	return aws.ToString(r.ID)
}
